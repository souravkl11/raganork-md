# X4-MD — X4 GAMING TECHNOLOGY

**X4-MD** is a customized WhatsApp bot for X4 Gaming Technology. It is a modified version based on [Raganork-MD by Sourav K](https://github.com/souravkl11/raganork-md), not the official Raganork-MD.

## Identity

- Bot name: `X4-MD`
- Brand: `X4 GAMING TECHNOLOGY`
- Owner label: `X4 NANBAN`
- Default mode: `private`
- Default command prefix: `.`
- Default automatic updates: disabled
- Default JavaScript eval: disabled

## Deploying on Render

Read [X4_DEPLOYMENT.md](./X4_DEPLOYMENT.md) before deploying.

For cloud hosting, create a **dedicated PostgreSQL database** for X4-MD and set `DATABASE_URL` in the Render service's secret environment variables. Do not reuse another bot's database.

Recommended environment:

```env
DATABASE_URL=<your-private-render-postgres-url>
SESSION=pair
PAIRING_NUMBER=<your-whatsapp-number-with-country-code>
MODE=private
BOT_NAME=X4-MD
BOT_INFO=X4 GAMING TECHNOLOGY;X4 NANBAN;default
SUDO=<authorized-owner-number>
HANDLERS=.,
AUTO_UPDATE=false
DISABLE_EVAL=true
TZ=Asia/Kolkata
```

Keep actual credentials in Render's secret environment settings. Never commit `DATABASE_URL`, WhatsApp session strings, pairing codes, API keys, or owner credentials to this repository or share them in chat.

For login, use the bot's own QR/pairing flow. Do not use third-party session-generator websites: anyone who receives a WhatsApp session string may be able to control the linked account.

## Plugin safety

The `.install` command loads JavaScript code into the bot process. A plugin therefore has the same runtime privileges as the bot. Install only source code you have personally reviewed and trust. Do not install unknown links just because they are hosted on GitHub or Gist.

## Updates

Automatic updates are disabled by default. The manual update system checks this X4 repository, not the upstream Raganork repository. Review updates before deploying them.

## Checks

```bash
yarn install --frozen-lockfile
yarn test:syntax
yarn test
```

## License and attribution

X4-MD is a modified work based on **Raganork-MD by Sourav K**:
https://github.com/souravkl11/raganork-md

This project is distributed under the terms of the GNU General Public License v3 or later, subject to the additional terms in the retained `NOTICE` file. Keep `LICENSE` and `NOTICE` with redistributed copies, clearly identify this as a modified version, and retain the required attribution. X4 branding does not imply endorsement by the original Raganork-MD author.
