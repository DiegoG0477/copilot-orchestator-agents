# Security / OWASP review

Apply threat-aware engineering without turning every task into a security rewrite.
- Consider relevant OWASP Top 10 classes: access control, cryptographic failures, injection, insecure design, misconfiguration, vulnerable dependencies, authentication failures, integrity failures, logging/monitoring gaps, SSRF.
- Trace trust boundaries, authorization, validation, secrets, deserialization, file/path handling, network fetches and command execution only where relevant.
- Prefer concrete exploitability/evidence over speculative findings.
- Never weaken existing controls merely to make tests pass.
- Report security-sensitive architectural expansion as NEEDS_APPROVAL rather than implementing it silently.
