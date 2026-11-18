# Linux / native Wayland 描画調査

## 最大化ウィンドウでのドラッグ（2026-11-18）

前回の全画面ホイールパンとは別に、KDEの最大化状態でグラフをドラッグすると約15〜22fpsになる問題を再現した。論理サイズ3200×1772、物理バッファ3840×2126。高さを公称倍率1.2で計算した2126.4と実バッファの端が一致せず、Cairoが矩形クリップを返せないため、GDKがGLテクスチャを毎フレームCPUに読み戻していた。全画面の3200×1800ではこの端数が発生しない。

記録サーフェスの倍率を丸め後のバッファ寸法から軸ごとに求めると、同じ最大化状態でGDKが矩形クリップを取得し、直接GL描画することを確認した。更新したAppImageでグラフにマウスポインターの押下・移動・解放イベントを送り、ドラッグ中にviewBoxが変化することを確認。WebKitの合成fpsは0.5秒ごとの20サンプルで約97〜121、中央値約116（開始前のアイドル時間を含む最初の値を除外）。

## 小数倍率対応後の実機確認（2026-11-18）

KDEの4K・120Hz画面は、FontClusterのトップレベルウィンドウに `preferred_scale(144)` を通知した。Waylandが定める単位は1/120なので倍率は1.2。修正版のGTKとWebKitはこの通知を共有し、グラフ、ページ全体、表示バッファに反映する。

| 確認箇所 | 通常ウィンドウ | 全画面 |
| --- | --- | --- |
| WebKitの論理サイズ | 1920×1080 | 3200×1800 |
| WebKitのDPR | 1.2 | 1.2 |
| グラフのcanvas | 2304×1296 | 3840×2160 |

Wayland通信で起動時の共有メモリバッファが2304×1296、全画面のGPU表示バッファが3840×2160であることを確認した。全画面でフィルターを開閉し、通常ウィンドウに戻した際もcanvasが追従した。

同じ4K画面の連続パンで、グラフのみ補正していた版は約48〜52fps、ページとウィンドウを小数倍率にした段階では主に約75〜85fpsだった。GTKのGPU描画に使う背景をCairoの記録サーフェスにすると、最終AppImageで約120fpsに到達した。長めの連続操作では約90〜96fpsの区間とそれ以下のサンプルもあり、120fps固定は未達。数値はWebKitコンポジターの計測で、モニターのリフレッシュレートやJavaScriptタイマーの回数とは別に記録した。グラフの背景ぼかしは有効。

さらに同じAppImageで `WEBKIT_USE_SKIA_FOR_COMPOSITION=0` を指定し、WebKitのTextureMapperによる合成と比較した。4K全画面で連続パン中の0.5秒ごとの値は、立ち上がりの後は大半が約119〜120fps、一部に約107〜118fpsがあった。6箇所の操作UIで `blur(12px)` が有効、フィルターパネルの開閉も確認した。このPCのランチャーにだけこの設定を適用した。

## 2026-11-18 の実機確認

- KDEでHDMI-A-1の選択中モードが3840×2160・60Hzだったため、ユーザーの指定で120Hzに切り替えた。設定が60Hzになった経緯は不明。
- 修正済みWebKitを共通にしてGTKを比較した。通常のGTKで16,667µsだったpaint clockの周期は、Wayland用の修正を含むGTKで8,333µsになった。同じ全画面WebGLクリア処理の平均は約60fpsから約80fpsに上がった。
- KDEのスケール1.2に対し、GTK3上のWebKitは `devicePixelRatio = 2` を返した。全画面3200×1800 CSSピクセルでは従来のグラフ描画バッファは6400×3600になる。専用GTKが持つ現在の出力モードと論理サイズを使い、グラフの描画倍率を補正した。新しいAppImageの実ウィンドウでは1920×1080 CSSピクセル、補正係数0.6、canvas実寸2304×1296をWeb Inspectorで確認した。
- このAppImageのグラフでユーザーが確認した合成fpsは、小さいウィンドウで約103、最大化時に約40。同じPCのブラウザーで開いたWebデモは全画面でも約120fpsとの申告。ネイティブ版は60fpsを超えたが、最大化時の120fpsは未達。残る差が生じている描画段階は未特定。

### 同じ公開デモでの比較

同じHDMI画面を4K・120Hz・120%に設定し、公開デモを全画面で開いてグラフを左右にパンした。操作ボタンの背景ぼかしは有効。MiniBrowserはAppImageと同じGTK・WebKitライブラリを読み込み、60fps優先設定を解除した。

| 実行環境 | WebのDPR | canvasの実寸 | 操作中の計測 |
| --- | ---: | ---: | --- |
| Chrome / Wayland | 1.2 | 3840×2159 | 500件の `Display::FrameDisplayed` から平均120fps |
| WebKitGTK MiniBrowser / Wayland | 2 | 6400×3600 | WebKitのコンポジターで約32〜35fps |
| FontCluster AppImage / Wayland（ローカルのグラフ） | 2、グラフのみ1.2に補正 | 3840×2160 | WebKitのコンポジターで約48〜52fps |

上の2行でTauriを介さずに差を再現した。Chromeは表示イベント、WebKitは合成fpsを測っている。AppImageではグラフのバッファを4Kに補正した後も、GTKのウィンドウ倍率は2だった。WebKitの `ThreadedCompositor::updateSceneAttributes` はページの論理サイズにこの倍率を掛けるため、3200×1800のページを6400×3600で合成する。合成面の画素数はモニターの約2.78倍。これだけでフレーム時間の差をすべて説明できるかは未検証。

同じランタイムの `webkit://gpu/stdout` はNVIDIA OpenGLと表示用の `DMA-BUF: XR24 [Rendering]` を報告した。別項目の `DMA-BUF export strategy: Unavailable` は `MemoryMappedGPUBuffer` のCPUマッピング診断。WebGLの描画結果は `GraphicsContextGLTextureMapperANGLE::prepareForDisplay` がテクスチャとして合成側へ渡すため、この診断値から毎フレームCPUに読み戻しているとは判断できない。

## 2026-11-16 の記録

## 対象と到達点

- 起点: `main` の v1.0.1 (`13e9e7b`)。
- 環境: Arch Linux / KDE Wayland / NVIDIA RTX 3060、ドライバー 615.78.08。
- 画面: HDMI-A-1 が 3840×2160 / 120Hz、DP-1 が 3840×2160 / 60Hz。両方ともスケール 1.2。
- 元の症状: AppImage のグラフが約 30fps、フィルターを開くとウィンドウが残ったまま操作不能。Web 版ではユーザー申告で 120fps。
- ネイティブ Wayland の修正版で表示・フィルター操作が可能になったことはユーザー確認済み。ただし元のフリーズの停止箇所は特定できておらず、原因を確定した修正とは言えない。
- 修正済み WebKit 同梱版でも、グラフのドラッグ中に表示された compositor FPS は **57〜59**。Canvas の個別描画回数を計測した値ではない。

## ブランチの変更

1. Tauri / Tao / Wry と JS API / CLI を更新。Linux のネイティブ Wayland とウィンドウ装飾の上流修正を取り込む。
2. Linux WebView 初期化時に、WebKit の公開 feature API で `PreferPageRenderingUpdatesNear60FPS` を無効化。Rust バインディングにない API は `dlopen2` で解決し、古い WebKit では既定動作を維持する。
3. Linux Tauri のグラフ専用カーソルを GTK がサイズ管理する名前付きカーソルに変更。SVG カーソルが巨大化する経路を避ける。タイトルバーとカーソルの最終的な見た目は未確認。
4. WebKitGTK 2.54.1 のタイマー式 vblank フォールバックを、GDK が報告する対象モニターの Hz に追従させるパッチを追加。待ち時間は整数ミリ秒への丸めを避ける。
5. 修正版 WebKit / JavaScriptCore / ワーカー / injected bundle をアプリ専用にビルド・同梱する手順を追加。OS のライブラリーは置き換えない。

アプリのドメイン状態やグラフの描画スケジューラーは変更していない。画面情報と描画周期は WebKit / GTK、WebView 設定は Linux のネイティブアダプター、カーソル表現はグラフ UI が担当する。グローバルストアや永続化は追加していない。

## 計測で分かったこと

### WebKit 側の 60Hz フォールバック

この環境では libdrm の `vbltest -M nvidia-drm` が失敗し、診断では `EOPNOTSUPP` を確認した。WebKit の vblank スレッドはタイマー待ちに入っていた。

上流 WebKit の [DisplayVBlankMonitorTimer.cpp](https://github.com/WebKit/WebKit/blob/webkitgtk-2.54.1/Source/WebKit/UIProcess/glib/DisplayVBlankMonitorTimer.cpp) はタイマーを 60Hz で初期化する。near-60 の設定を無効にするだけでは、この時計の周期は上がらない。

今回のパッチ適用後は、既存の `WEBKIT_DISPLAY_REFRESH_THROTTLE_FPS` の拒否メッセージから、表示リンクが 120Hz を選ぶことを確認した。119 を指定した診断起動では、120 の約数でないため設定が拒否され、次のログになった。

```text
WEBKIT_DISPLAY_REFRESH_THROTTLE_FPS=119 rejected: not a factor of refresh rate 120fps (remainder 1)
```

### 残っている GTK 側の周期

追加の診断出力では次を確認した。診断用の出力追加は配布用パッチに含めていない。

```text
FC page cadence: nominal=120 preferred=120 prefer60=0
FC GTK paint: frame=60 refresh_us=16667 frame_delta_us=16366 pending=1
FC GTK paint: frame=120 refresh_us=16667 frame_delta_us=16922 pending=1
```

つまりページ側は 120fps を要求しているが、GTK の paint clock は約 16.67ms の周期を報告している。WebKit のタイマー修正だけでは、ユーザーが見ている約 60fps の状態を解消できなかった。

GTK3 の [gdkframeclock.c](https://github.com/GNOME/gtk/blob/gtk-3-24/gdk/gdkframeclock.c) には、フレーム履歴から周期が得られない場合の 16,667μs フォールバックがある。[Wayland バックエンド](https://github.com/GNOME/gtk/blob/gtk-3-24/gdk/wayland/gdkwindow-wayland.c) はフレームコールバックでモニターの周期を取得する一方、OpenGL 描画時は EGL 側が commit を担当する。**この OpenGL 経路で GTK のタイミング情報が更新されない可能性が次の調査対象であり、具体的な発生経路までは未確定。**

GTK を修正して同梱する案を提示した時点で、ユーザーの指示によりブランチへ整理した。GTK の修正・同梱は未実施。

### NVIDIA / Wayland 起動

私有 WebKit の AppImage は、通常起動では Wayland protocol error 71 で終了した。`__NV_DISABLE_EXPLICIT_SYNC=1` をプロセス単位で指定すると起動した。この設定をアプリ全体の既定値にはしていない。他の GPU / ドライバーでの必要性も未検証。

## 検証と残件

- `pnpm check`、`cargo fmt --check`、Tauri リリースビルド、WebKit 全体のビルド、AppImage の生成まで成功。既存の Tailwind 警告は残る。
- 私有版の WebKit / JavaScriptCore / ワーカー / injected bundle が実行プロセスに読み込まれることを確認した。
- シェル構文検査と `git diff --check` は成功。ユーザーの方針に従い、テストコードは追加していない。
- 120fps、私有 WebKit 同梱版でのフィルター再検証、タイトルバー・カーソルの最終確認は未完了。
- 元のフィルターフリーズ、最初の約 30fps、残る約 60fps を一つの原因と断定しない。
- この Arch 上で作った AppImage は、古い glibc を含む他の Linux 環境向けの配布検証をしていない。

再開する場合は、まず GTK の Wayland/OpenGL 経路のフレーム履歴と paint clock の関係を調べる。GTK 自体の変更が必要なら、その保守範囲を確認する。120Hz 固定値やアプリ側の独自タイマーで回避せず、時計を所有する層で画面情報を扱う。

ビルド・起動手順と保守上の注意は [README.md](README.md) を参照。ローカルの生成物と診断ログは `output/webkitgtk-build/` 以下にあり、Git には含めていない。
