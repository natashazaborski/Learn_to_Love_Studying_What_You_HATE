# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's **Report a vulnerability** feature (Security advisories) on this repository rather than in a public issue. Include steps to reproduce and the impact you expect.

## Scope and threat model (Phase 01)

- The gateway is designed for **local, single-user use on loopback**. It is not hardened for public, multi-user deployment with a shared API key (see master plan §13.2).
- Of particular interest:
  - anything that leaks provider credentials to the browser, logs or storage
  - ways to use `/api/ai` as a general AI proxy, or to choose models and prompts from the browser
  - bypasses of the origin, host or rate-limit guards
  - injection through imported or generated content that leads to HTML or script execution
  - loss of local data during migrations or errors
- Browser storage is not encrypted by this app. Physical or OS-account access to the device is out of scope.
