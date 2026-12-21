# X4-MD deployment and secrets

X4-MD is a modified version based on Raganork-MD by Sourav K. Keep the upstream LICENSE and NOTICE files and this attribution when redistributing.

## Render requirements

Create a dedicated PostgreSQL database for X4-MD. Render cloud instances need a persistent database because WhatsApp authentication state and bot configuration are stored there.

Set these environment variables in the Render service (never commit real values):

- `DATABASE_URL`: the **internal** connection URL of the dedicated X4 PostgreSQL database.
- `SESSION=pair`: start the pairing-code login flow.
- `PAIRING_NUMBER`: your WhatsApp number in international digits-only format, e.g. `919876543210`.
- `MODE=private`
- `BOT_NAME=X4-MD`
- `BOT_INFO=X4 GAMING TECHNOLOGY;X4 NANBAN;default`
- `SUDO`: authorized X4 administrator number(s), comma-separated, international digits-only.
- `HANDLERS=.,`
- `AUTO_UPDATE=false`
- `DISABLE_EVAL=true`
- `TZ=Asia/Kolkata`

The exact Render PostgreSQL URL and service credentials must be created in your own Render account. Do not paste them into chat or commit them to GitHub. Use Render's environment-variable/secret interface.

## WhatsApp session safety

- Pair X4-MD directly using the pairing code printed by the running service.
- Do not send your session string, pairing code, database URL, or WhatsApp credentials to third-party session-generator sites or people.
- Use a dedicated X4 database. Do not point X4-MD at a database used by another bot.
- Keep the GitHub repository private if you do not want your custom source code publicly visible. A public repository does not expose Render environment secrets, but it does expose source code.

## Updates and notifications

Automatic upstream updates are disabled by default. The manual updater has been redirected to this X4 repository. On successful boot/restart, X4-MD sends its startup notice to the configured owner chat. An update announcement is included when the updater records a version change.

## External APIs

The core bot does not require a separate paid API key. Optional features may require their own provider credentials (for example AI, media recognition, or hosting redeploy integrations). Add only the API keys for features you intentionally enable, through Render secrets.
