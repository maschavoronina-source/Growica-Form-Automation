# Growica Form Automation

Growica prepares batches of reports about suspicious activity, submits them to a preconfigured site, and stores the result for each target in SQLite. Archived batches are read-only and are excluded from the submission queue.

## Run locally on Windows

1. Install Node.js 24 for Windows using the **Windows Installer (.msi)**. If PowerShell was open during installation, close it and open a new window. Run `node -v` and confirm that the version starts with `v24.`. No `npm install` step is required. [Download Node.js](https://nodejs.org/en/download/)
2. In File Explorer, open the project folder that contains `app.mjs`. Press `Ctrl+L` and copy the full path. In PowerShell, type `cd` followed by a space and the copied path in double quotes. Press Enter. The example below uses `C:\Projects\Growica-Form-Automation` as the project folder.

   ```powershell
   cd "C:\Projects\Growica-Form-Automation"
   ```

3. Have the submission API key from your team's access administrator ready. Run the commands below one at a time, pressing Enter after each one. When the first command prompts you for the key, paste it and press Enter before running the next two commands.

   ```powershell
   $env:SUBMISSION_API_TOKEN = Read-Host "Enter your submission API key"
   $env:SUBMISSION_API_ENABLED = '1'
   node app.mjs
   ```

4. When PowerShell displays `Growica is running at ...`, open the address shown in your browser. The default address is [http://127.0.0.1:4176](http://127.0.0.1:4176). The server listens only on `127.0.0.1`, so Growica is accessible on your computer. Keep PowerShell open while using Growica. Press `Ctrl+C` in that window to stop it.

The startup settings apply to the current PowerShell window. If you open a new window, return to the project folder and repeat the commands in step 3.

### If the port is in use

If Growica is already running, stop it by pressing `Ctrl+C` in the PowerShell window where it is running. If another program is using the port, choose an available port. In the same window where you entered the API key, run the following commands.

```powershell
$env:PORT = '4177'
node app.mjs
```

Open the address that Growica displays. The server binds to the port before opening the database. If the port is in use, Growica reports an error and leaves the process using that port running. Run one instance with the default database, `data/growica.sqlite`.

## Usage

Select the target type and enter one target per line. Select the threat type, provide a reason, and accept the processing terms. Once **Start batch** is available, click it and review the result for each target. You can retry only submissions with a confirmed failure.

## Limits

A batch can contain up to 500 non-empty lines and one optional attachment. Accepted formats are JPG, JPEG, PNG, and PDF, with a maximum file size of 2,000,000 bytes. A file signature check is separate from malware scanning. See the [specification](SPECIFICATION.md).
