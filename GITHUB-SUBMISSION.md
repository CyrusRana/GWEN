# Put GWEN on GitHub

This folder is the ongoing GWEN web-first project. It already contains its React/Vite frontend, Node service, shared agent and permission modules, provider adapters, tests, hologram asset, setup guide, and development status report. The `.github/workflows/ci.yml` workflow will run type checking, tests, and a production build on pushes and pull requests.

## Before the first push

1. Create an empty repository in your GitHub account named `GWEN` (or another name you choose). Do not add a generated README, license, or `.gitignore`; this project already has a README and ignore rules.
2. Open PowerShell in this project folder. Check that `.env` is not present and that `git status --short` does not list API keys, personal files, or generated output.
3. Run the following, replacing the URL with the HTTPS or SSH URL GitHub gives you:

```powershell
git init -b main
git add .
git status --short
git commit -m "Start GWEN web-first AI agent"
git remote add origin YOUR_GWEN_GITHUB_REPOSITORY_URL
git push -u origin main
```

GitHub will run the workflow after the push. Review the Actions result; a workflow file being present does not mean its checks have passed. The current development environment blocks some loopback HTTP tests, so its local full-suite result is documented in `DEVELOPMENT-STATUS.md`.

## Keep credentials private

- Never commit `.env`, provider keys, passwords, OAuth secrets, generated memory, or personal files.
- `.env.example` contains blank names only. The local service reads credentials from its process environment; see `README.md` for PowerShell setup.
- Do not add API keys as frontend `VITE_*` variables. Those are bundled into browser code.
- If a secret is ever committed, revoke/rotate it at the provider. Deleting it in a later commit does not remove it from Git history.

## Current project status

GWEN is an ongoing project rather than a finished assistant. The status report lists what has been implemented, what has been verified, the required provider credentials, and the incomplete face/liveness, animated avatar, booking, email/calendar, and Windows companion work. Keep that report current as features are implemented and tested.

No remote is configured in the supplied workspace. The source is prepared for GitHub, but no repository has been created or published by these instructions.
