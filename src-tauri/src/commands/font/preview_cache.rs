//! File-backed preview cache. Let ritecache manage byte counts and recency,
//! but commit an eviction only after its file is gone.
use ritecache::{Cache, FileSize, LruCache};
use std::collections::hash_map::RandomState;
use std::fs::{self, File};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tempfile::NamedTempFile;

pub(super) struct PreviewCache {
    root: PathBuf,
    entries: LruCache<PathBuf, u64, RandomState, FileSize>,
}

impl PreviewCache {
    pub(super) fn open(root: &Path, capacity: u64) -> io::Result<Self> {
        let mut cache = Self {
            root: root.to_owned(),
            entries: LruCache::with_meter_and_hasher(capacity, FileSize, RandomState::new()),
        };
        let mut files = Vec::new();
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let meta = match entry.metadata() {
                Ok(meta) if meta.is_file() => meta,
                Ok(_) => continue,
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            files.push((meta.modified()?, entry.path(), meta.len()));
        }
        files.sort_unstable_by_key(|(mtime, _, _)| *mtime);
        for (_, path, size) in files {
            if size > capacity {
                Self::remove_file(&path)?;
            } else {
                cache.make_room(size)?;
                cache.entries.put(path, size);
            }
        }
        Ok(cache)
    }

    fn remove_file(path: &Path) -> io::Result<()> {
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(io::Error::new(
                e.kind(),
                format!("Failed to evict {}: {e}", path.display()),
            )),
        }
    }

    fn make_room(&mut self, size: u64) -> io::Result<()> {
        let available_for_existing =
            self.entries.capacity().checked_sub(size).ok_or_else(|| {
                io::Error::new(ErrorKind::InvalidInput, "Preview exceeds cache capacity")
            })?;
        while self.entries.size() > available_for_existing {
            let (oldest, _) = self
                .entries
                .peek_by_policy()
                .ok_or_else(|| io::Error::other("Preview cache size exceeds its indexed files"))?;
            Self::remove_file(oldest)?;
            self.entries.pop_by_policy();
        }
        Ok(())
    }

    pub(super) fn get_file(&mut self, key: &str) -> io::Result<Option<File>> {
        let path = self.root.join(key);
        if !self.entries.contains(&path) {
            return Ok(None);
        }
        // Open with write access for SetFileTime on Windows.
        let file = match File::options().read(true).write(cfg!(windows)).open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                self.entries.pop(&path);
                return Ok(None);
            }
            Err(e) => return Err(e),
        };
        file.set_modified(SystemTime::now())?;
        self.entries.get(&path);
        Ok(Some(file))
    }

    pub(super) fn insert_file(&mut self, key: &str, file: NamedTempFile) -> io::Result<()> {
        // Another request may have filled this key while we rendered or downloaded.
        if self.get_file(key)?.is_some() {
            return Ok(());
        }
        let size = file.as_file().metadata()?.len();
        self.make_room(size)?;
        let path = self.root.join(key);
        file.persist(&path)?;
        self.entries.put(path, size);
        Ok(())
    }
}
