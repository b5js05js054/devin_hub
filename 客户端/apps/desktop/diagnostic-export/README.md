# Export local Desktop diagnostics

English | [中文](README.zh.md)

Open the Desktop application menu and select **Export Local Diagnostics…**. Review the list of fields, select **Choose File…**, then save the JSON file in a folder on your device. To replace an existing JSON file, confirm the replacement in the system file picker. To cancel, close either dialog. The shell samples the diagnostic fields only after you choose a destination.

The file contains the application, Electron and Node.js release versions, the operating system, processor architecture, interface language, backend and update phases, and crash report counts. An unrecognized version or platform value appears as `null`. Each export is limited to 1,024 UTF-8 bytes. Paths, credentials, account details, conversations, error messages and logs stay out of the file. You can inspect the JSON before deciding whether to share it. Saving does not upload the file.

Crash counts come from regular files with Desktop crash report names in the application's logs directory. The shell counts up to 256 directory entries and reads only names and file types. `complete` gives the counts at the time of the scan. `partial` gives counts for the entries inspected. `unavailable` means the directory could not be read. A missing directory gives zero counts. The separate raw report named by the fatal recovery dialog can contain private information.

If saving fails, choose a writable local folder and a file name ending in `.json`. The desktop shell saves through a temporary sibling and replaces the selected file only after writing the complete summary.
