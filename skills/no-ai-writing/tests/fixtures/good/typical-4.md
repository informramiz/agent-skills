<!-- channel: docs -->
## Rotate your API key

1. Open **Settings > API**.
2. Click **Rotate**. The old key keeps working for 24 hours.
3. Paste the new key into your `.env` file as `API_KEY` and restart the service.

If requests start returning 401 after the restart, the process is still holding the old key. Check with `printenv API_KEY`.

Keys are 40 characters. Anything shorter is a truncated paste.
