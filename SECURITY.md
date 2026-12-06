# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.x` | Yes |

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for suspected security vulnerabilities.

Report security issues privately via either:

1. **GitHub Security Advisories:** https://github.com/wikidrive-app/wikidrive-mcp/security/advisories/new
2. **Email:** `support@wikidrive.app` (subject: `[Security] wikidrive-mcp`)

Include steps to reproduce, affected version, and potential impact. We acknowledge reports within 48 hours and coordinate disclosure once a fix is released.

## Credential Handling

- Local OAuth credentials are stored at `~/.wikidrive/credentials.json` with directory mode `0700` and file mode `0600`.
- Tokens are bound to the configured endpoint origin and never logged in plaintext.
- Remove local credentials at any time with `npx wikidrive-mcp --logout`.
