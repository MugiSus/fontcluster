#!/usr/bin/env python3
"""Export FontCLIP's text encoder to ONNX and prepare a matching tokenizer.json.

Produces two assets compatible with FontCluster's model bundle contract:
  - `text_model.onnx`: input `input_ids` (int64[batch, 77]) -> output
    `text_embeds` (float32[batch, 512], L2-normalized).
  - `tokenizer.json`: HuggingFace `tokenizers` JSON configured with CLIP's BPE
    vocabulary, max length 77, truncation, and zero-padding so Rust's
    `tokenizers` crate matches OpenAI `clip.tokenize` identically.

This script is self-contained: it reads the FontCLIP ViT-B/32 PyTorch checkpoint
directly, folds the text LoRA adapters (r=256, alpha=1024, Q/K/V and post-output
projection matching yukistavailable/FontCLIP's ExMultiheadAttention) into standard
linear weights, and exports a clean ONNX graph with no external CLIP/LoRA deps.

Requirements:
    pip install torch onnx onnxruntime numpy
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn as nn
import torch.nn.functional as F

CLIP_TOKENIZER_URL = (
    "https://huggingface.co/openai/clip-vit-base-patch32/resolve/main/tokenizer.json"
)
CONTEXT_LENGTH = 77
WIDTH = 512
HEADS = 8
LAYERS = 12
VOCAB_SIZE = 49408

BUILTIN_ATTRIBUTES = [
    "angular",
    "artistic",
    "attention-grabbing",
    "attractive",
    "bad",
    "boring",
    "calm",
    "charming",
    "clumsy",
    "complex",
    "cursive",
    "delicate",
    "disorderly",
    "display",
    "dramatic",
    "formal",
    "fresh",
    "friendly",
    "gentle",
    "graceful",
    "happy",
    "italic",
    "legible",
    "modern",
    "playful",
    "pretentious",
    "serif",
    "sharp",
    "sloppy",
    "soft",
    "strong",
    "technical",
    "thin",
    "warm",
    "wide",
]


class QuickGELU(nn.Module):
    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * torch.sigmoid(1.702 * x)


class CausalSelfAttention(nn.Module):
    """Standard multi-head causal self-attention with merged FontCLIP LoRA weights."""

    def __init__(self, width: int, heads: int, context_length: int) -> None:
        super().__init__()
        self.width = width
        self.heads = heads
        self.head_dim = width // heads
        self.scale = 1.0 / math.sqrt(self.head_dim)

        self.in_proj_weight = nn.Parameter(torch.empty(3 * width, width))
        self.in_proj_bias = nn.Parameter(torch.empty(3 * width))
        self.out_proj = nn.Linear(width, width)

        mask = torch.full((context_length, context_length), float("-inf"))
        mask = torch.triu(mask, diagonal=1)
        self.register_buffer("causal_mask", mask, persistent=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: [batch, seq, width]
        bsz, seq_len, width = x.shape
        qkv = F.linear(x, self.in_proj_weight, self.in_proj_bias)
        q, k, v = qkv.chunk(3, dim=-1)

        q = q.view(bsz, seq_len, self.heads, self.head_dim).transpose(1, 2)
        k = k.view(bsz, seq_len, self.heads, self.head_dim).transpose(1, 2)
        v = v.view(bsz, seq_len, self.heads, self.head_dim).transpose(1, 2)

        scores = torch.matmul(q, k.transpose(-2, -1)) * self.scale
        scores = scores + self.causal_mask[:seq_len, :seq_len]
        weights = torch.softmax(scores, dim=-1)
        attn = torch.matmul(weights, v)
        attn = attn.transpose(1, 2).contiguous().view(bsz, seq_len, width)
        return self.out_proj(attn)


class ResidualAttentionBlock(nn.Module):
    def __init__(self, width: int, heads: int, context_length: int) -> None:
        super().__init__()
        self.ln_1 = nn.LayerNorm(width)
        self.attn = CausalSelfAttention(width, heads, context_length)
        self.ln_2 = nn.LayerNorm(width)
        self.c_fc = nn.Linear(width, width * 4)
        self.gelu = QuickGELU()
        self.c_proj = nn.Linear(width * 4, width)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = x + self.attn(self.ln_1(x))
        x = x + self.c_proj(self.gelu(self.c_fc(self.ln_2(x))))
        return x


class FontClipTextEncoder(nn.Module):
    """Standalone FontCLIP ViT-B/32 text tower returning L2-normalized 512-D embeddings."""

    def __init__(self) -> None:
        super().__init__()
        self.token_embedding = nn.Embedding(VOCAB_SIZE, WIDTH)
        self.positional_embedding = nn.Parameter(torch.empty(CONTEXT_LENGTH, WIDTH))
        self.resblocks = nn.ModuleList(
            [ResidualAttentionBlock(WIDTH, HEADS, CONTEXT_LENGTH) for _ in range(LAYERS)]
        )
        self.ln_final = nn.LayerNorm(WIDTH)
        self.text_projection = nn.Parameter(torch.empty(WIDTH, WIDTH))

    def forward(self, input_ids: torch.Tensor) -> torch.Tensor:
        x = self.token_embedding(input_ids) + self.positional_embedding
        for block in self.resblocks:
            x = block(x)
        x = self.ln_final(x)

        # Select the <|endoftext|> token (49407, strictly the max token ID).
        eos_indices = input_ids.argmax(dim=-1)
        batch_indices = torch.arange(input_ids.shape[0], device=input_ids.device)
        pooled = x[batch_indices, eos_indices] @ self.text_projection
        return F.normalize(pooled, p=2, dim=-1)


def sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def load_merged_text_encoder(
    checkpoint: Path,
    lora_r: int = 256,
    lora_alpha: float = 1024.0,
) -> FontClipTextEncoder:
    raw = torch.load(checkpoint, map_location="cpu", weights_only=False)
    if isinstance(raw, dict) and "model_state_dict" in raw:
        sd = raw["model_state_dict"]
    elif isinstance(raw, dict) and "state_dict" in raw:
        sd = raw["state_dict"]
    else:
        sd = raw

    scale = lora_alpha / float(lora_r)
    encoder = FontClipTextEncoder()

    with torch.no_grad():
        encoder.token_embedding.weight.copy_(sd["token_embedding.weight"].float())
        encoder.positional_embedding.copy_(sd["positional_embedding"].float())
        encoder.ln_final.weight.copy_(sd["ln_final.weight"].float())
        encoder.ln_final.bias.copy_(sd["ln_final.bias"].float())
        encoder.text_projection.copy_(sd["text_projection"].float())

        eye = torch.eye(WIDTH, dtype=torch.float32)

        for i, block in enumerate(encoder.resblocks):
            prefix = f"transformer.resblocks.{i}"
            block.ln_1.weight.copy_(sd[f"{prefix}.ln_1.weight"].float())
            block.ln_1.bias.copy_(sd[f"{prefix}.ln_1.bias"].float())
            block.ln_2.weight.copy_(sd[f"{prefix}.ln_2.weight"].float())
            block.ln_2.bias.copy_(sd[f"{prefix}.ln_2.bias"].float())

            # Fold Q/K/V LoRA into in_proj_weight:
            # y = x @ W^T + b + scale * (x @ A @ B) = x @ (W + scale * (A @ B)^T)^T + b
            in_weight = sd[f"{prefix}.attn.in_proj_weight"].float().clone()
            in_bias = sd[f"{prefix}.attn.in_proj_bias"].float().clone()
            for slot, name in enumerate(("q", "k", "v")):
                a_key = f"{prefix}.attn.{name}_lora_proj_weight_a"
                b_key = f"{prefix}.attn.{name}_lora_proj_weight_b"
                if a_key in sd and b_key in sd:
                    delta = (sd[a_key].float() @ sd[b_key].float()).T * scale
                    in_weight[slot * WIDTH : (slot + 1) * WIDTH] += delta
            block.attn.in_proj_weight.copy_(in_weight)
            block.attn.in_proj_bias.copy_(in_bias)

            # Fold FontCLIP's post-out_proj LoRA into out_proj:
            # ExMultiheadAttention computes y = x @ W^T + b, then y + scale * (y @ A @ B)
            # = y @ (I + scale * A @ B) = x @ (M^T @ W)^T + (b @ M).
            out_weight = sd[f"{prefix}.attn.out_proj.weight"].float()
            out_bias = sd[f"{prefix}.attn.out_proj.bias"].float()
            out_a_key = f"{prefix}.attn.out_lora_proj_weight_a"
            out_b_key = f"{prefix}.attn.out_lora_proj_weight_b"
            if out_a_key in sd and out_b_key in sd:
                m = eye + scale * (sd[out_a_key].float() @ sd[out_b_key].float())
                out_weight = m.T @ out_weight
                out_bias = out_bias @ m
            block.attn.out_proj.weight.copy_(out_weight)
            block.attn.out_proj.bias.copy_(out_bias)

            block.c_fc.weight.copy_(sd[f"{prefix}.mlp.c_fc.weight"].float())
            block.c_fc.bias.copy_(sd[f"{prefix}.mlp.c_fc.bias"].float())
            block.c_proj.weight.copy_(sd[f"{prefix}.mlp.c_proj.weight"].float())
            block.c_proj.bias.copy_(sd[f"{prefix}.mlp.c_proj.bias"].float())

    encoder.eval()
    return encoder


def prepare_tokenizer_json(source_path: Path | None, output_path: Path) -> None:
    if source_path is not None and source_path.exists():
        raw_text = source_path.read_text(encoding="utf-8")
    else:
        with urllib.request.urlopen(CLIP_TOKENIZER_URL) as response:
            raw_text = response.read().decode("utf-8")

    data: dict[str, Any] = json.loads(raw_text)
    data["truncation"] = {
        "direction": "Right",
        "max_length": CONTEXT_LENGTH,
        "strategy": "LongestFirst",
        "stride": 0,
    }
    data["padding"] = {
        "strategy": {"Fixed": CONTEXT_LENGTH},
        "direction": "Right",
        "pad_to_multiple_of": None,
        "pad_id": 0,
        "pad_type_id": 0,
        "pad_token": "!",
    }
    output_path.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def convert_weights_to_fp16(onnx_path: Path) -> None:
    """Quantizes large FP32 initializers to FP16 with Cast nodes to halve model size
    while preserving FP32 activations and LayerNorm/Softmax precision."""
    model = onnx.load(str(onnx_path))
    graph = model.graph

    large_init_names: set[str] = set()
    for init in graph.initializer:
        if init.data_type == onnx.TensorProto.FLOAT and len(onnx.numpy_helper.to_array(init).ravel()) >= 4096:
            arr_f16 = onnx.numpy_helper.to_array(init).astype(np.float16)
            fp16_name = f"{init.name}_fp16"
            new_init = onnx.numpy_helper.from_array(arr_f16, name=fp16_name)
            large_init_names.add(init.name)
            init.CopyFrom(new_init)

    cast_nodes = [
        onnx.helper.make_node(
            "Cast",
            inputs=[f"{name}_fp16"],
            outputs=[name],
            to=onnx.TensorProto.FLOAT,
            name=f"Cast_{name}_to_fp32",
        )
        for name in sorted(large_init_names)
    ]
    for idx, node in enumerate(cast_nodes):
        graph.node.insert(idx, node)

    onnx.checker.check_model(model)
    onnx.save(model, str(onnx_path))


def update_manifest(manifest_path: Path, text_sha256: str, tokenizer_sha256: str) -> None:
    data: dict[str, Any] = json.loads(manifest_path.read_text(encoding="utf-8"))
    checksums = data.setdefault("checksums", {})
    checksums["textModelSha256"] = text_sha256
    checksums["tokenizerSha256"] = tokenizer_sha256
    manifest_path.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"Updated {manifest_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--checkpoint",
        type=Path,
        required=True,
        help="Path to the FontCLIP ViT-B/32 PyTorch checkpoint (.pt).",
    )
    parser.add_argument(
        "--tokenizer-source",
        type=Path,
        default=None,
        help="Optional local path to openai/clip-vit-base-patch32 tokenizer.json.",
    )
    parser.add_argument("--lora-r", type=int, default=256)
    parser.add_argument("--lora-alpha", type=float, default=1024.0)
    parser.add_argument(
        "--fp16-weights",
        action="store_true",
        help="Store large weight matrices in FP16 (~127 MB vs ~254 MB) with FP32 compute.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        required=True,
        help="Directory where text_model.onnx and tokenizer.json will be written.",
    )
    parser.add_argument(
        "--verify-embeddings",
        type=Path,
        default=Path("src-tauri/resources/fontclip-prompt-embeddings.f32"),
        help="Reference 35x512 FP32 prompt embeddings file (used when tokenizers pkg is installed).",
    )
    parser.add_argument(
        "--update-manifest",
        action="store_true",
        help="Also patch checksums.textModelSha256 and tokenizerSha256 in <output-dir>/model.json.",
    )
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    onnx_path = args.output_dir / "text_model.onnx"
    tokenizer_path = args.output_dir / "tokenizer.json"

    print(f"Loading and merging FontCLIP text encoder from {args.checkpoint}...")
    encoder = load_merged_text_encoder(
        args.checkpoint,
        lora_r=args.lora_r,
        lora_alpha=args.lora_alpha,
    )

    dummy_ids = torch.zeros((2, CONTEXT_LENGTH), dtype=torch.long)
    dummy_ids[:, 0] = 49406
    dummy_ids[:, 1] = 49407

    print(f"Exporting ONNX text encoder to {onnx_path}...")
    torch.onnx.export(
        encoder,
        (dummy_ids,),
        str(onnx_path),
        input_names=["input_ids"],
        output_names=["text_embeds"],
        dynamic_axes={
            "input_ids": {0: "batch"},
            "text_embeds": {0: "batch"},
        },
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )

    if args.fp16_weights:
        print("Converting weight initializers to FP16...")
        convert_weights_to_fp16(onnx_path)

    print(f"Writing CLIP tokenizer to {tokenizer_path}...")
    prepare_tokenizer_json(args.tokenizer_source, tokenizer_path)

    # Smoke-test ONNX Runtime execution on dummy batch.
    session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    out = session.run(["text_embeds"], {"input_ids": dummy_ids.numpy().astype(np.int64)})[0]
    assert out.shape == (2, WIDTH), f"Unexpected ONNX output shape: {out.shape}"
    norms = np.linalg.norm(out, axis=-1)
    assert np.allclose(norms, 1.0, atol=1e-4), f"Embeddings not unit-norm: {norms}"

    # Verify against reference embeddings when Python tokenizers package is available.
    if args.verify_embeddings and args.verify_embeddings.exists():
        try:
            from tokenizers import Tokenizer

            tok = Tokenizer.from_file(str(tokenizer_path))
            prompts = [f"{attr} font" for attr in BUILTIN_ATTRIBUTES]
            ids = np.array([e.ids for e in tok.encode_batch(prompts)], dtype=np.int64)
            embeds = session.run(["text_embeds"], {"input_ids": ids})[0]
            raw = args.verify_embeddings.read_bytes()
            ref = np.array(
                struct.unpack(f"<{len(raw) // 4}f", raw), dtype=np.float32
            ).reshape(len(prompts), WIDTH)
            cosines = np.sum(embeds * ref, axis=-1)
            print(
                f"Parity vs {args.verify_embeddings}: "
                f"min cosine = {float(np.min(cosines)):.6f}, "
                f"mean cosine = {float(np.mean(cosines)):.6f}"
            )
        except ImportError:
            print("[info] Python 'tokenizers' not installed; verify parity with Rust cargo test.")

    text_sha256 = sha256_file(onnx_path)
    tokenizer_sha256 = sha256_file(tokenizer_path)
    size_mb = onnx_path.stat().st_size / (1024 * 1024)
    print(f"\nExported {onnx_path.name} ({size_mb:.1f} MB) and {tokenizer_path.name}")
    print("SHA-256 checksums for model.json:")
    print(f'  "textModelSha256": "{text_sha256}",')
    print(f'  "tokenizerSha256": "{tokenizer_sha256}"')

    manifest_path = args.output_dir / "model.json"
    if args.update_manifest and manifest_path.exists():
        update_manifest(manifest_path, text_sha256, tokenizer_sha256)


if __name__ == "__main__":
    main()
