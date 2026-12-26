# Going back to an older version

Before an update changes the database, the app saves an encrypted copy of it beside it, named after the database's version (`nexum.db.v12`), and keeps it for 30 days. An older app can't open a database that a newer one has changed: it says so and leaves it as it is.

To go back:

1. Quit the app completely (menu **Quit Completely**, so nothing goes on in the background).
2. Install the older version, but don't open it yet.
3. In the data folder, delete `nexum.db`, `nexum.db-wal` and `nexum.db-shm`.
4. Rename the copy to `nexum.db`, then open the app.

What you did after the update is lost.

| System  | Data folder                                               |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/io.github.lgiucleab.nexum` |
| Windows | `%APPDATA%\io.github.lgiucleab.nexum`                     |
| Linux   | `~/.local/share/io.github.lgiucleab.nexum`                |
