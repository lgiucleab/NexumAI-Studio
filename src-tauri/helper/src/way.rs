//! The way to the helper of a folder: a socket in it on Linux and macOS, a named pipe on Windows.
//! Only the user can open it, and [`crate::server`] asks for the key too.

pub use system::{Way, reach};

/// What stands in the helper's folder for the way to it.
pub const NAME: &str = "socket";

#[cfg(unix)]
mod system {
    use super::NAME;
    use std::io::Result;
    use std::path::{Path, PathBuf};
    use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
    use tokio::net::{UnixListener, UnixStream};

    /// The helper's end.
    pub struct Way {
        listener: UnixListener,
        path: PathBuf,
    }

    impl Way {
        /// Opens it in `dir`, whose lock the caller holds.
        pub fn open(dir: &Path) -> Result<Self> {
            let path = dir.join(NAME);
            let _ = std::fs::remove_file(&path); // left by one that was killed
            let listener = UnixListener::bind(&path)?;
            Ok(Self { listener, path })
        }

        /// The next connection.
        pub async fn next(&mut self) -> Result<(OwnedReadHalf, OwnedWriteHalf)> {
            Ok(self.listener.accept().await?.0.into_split())
        }
    }

    impl Drop for Way {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.path);
        }
    }

    /// Connects to the helper in `dir`.
    pub async fn reach(dir: &Path) -> Result<(OwnedReadHalf, OwnedWriteHalf)> {
        Ok(UnixStream::connect(dir.join(NAME)).await?.into_split())
    }
}

#[cfg(windows)]
mod system {
    use super::NAME;
    use std::fs::File;
    use std::io::{Error, ErrorKind, Result};
    use std::path::{Path, PathBuf};
    use tokio::io::{ReadHalf, WriteHalf, split};
    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };

    /// The helper's end. Every user sees the names of pipes, so each helper makes up its own and
    /// writes it down in its folder: nobody else can wait there for the app in its place.
    pub struct Way {
        name: String,
        /// Waits for the next connection.
        free: NamedPipeServer,
        path: PathBuf,
    }

    impl Way {
        /// Opens it in `dir`, whose lock the caller holds.
        pub fn open(dir: &Path) -> Result<Self> {
            let path = dir.join(NAME);
            let _ = std::fs::remove_file(&path); // left by one that was killed
            let mut made_up = [0; 16];
            getrandom::fill(&mut made_up).map_err(Error::other)?;
            let made_up = u128::from_ne_bytes(made_up);
            let name = format!(r"\\.\pipe\nexum-helper-{made_up:032x}");
            // Only the user may write to it: that is what the system gives a pipe by itself.
            let free = ServerOptions::new()
                .first_pipe_instance(true)
                .create(&name)?;
            std::fs::write(&path, &name)?;
            Ok(Self { name, free, path })
        }

        /// The next connection.
        pub async fn next(
            &mut self,
        ) -> Result<(ReadHalf<NamedPipeServer>, WriteHalf<NamedPipeServer>)> {
            let came = self.free.connect().await;
            // Also after a failure: this end is of no use any more.
            let next = ServerOptions::new().create(&self.name)?;
            let taken = std::mem::replace(&mut self.free, next);
            came.map(|()| split(taken))
        }
    }

    impl Drop for Way {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.path);
        }
    }

    /// Connects to the helper in `dir`.
    pub async fn reach(
        dir: &Path,
    ) -> Result<(ReadHalf<NamedPipeClient>, WriteHalf<NamedPipeClient>)> {
        let path = dir.join(NAME);
        let name = std::fs::read_to_string(&path)?;
        // One that was killed left its name behind, which another user's program could take now.
        if File::open(dir.join("lock"))?.try_lock().is_ok() {
            let _ = std::fs::remove_file(&path);
            return Err(ErrorKind::NotFound.into());
        }
        Ok(split(ClientOptions::new().open(name)?))
    }
}
