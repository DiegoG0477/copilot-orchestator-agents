# Security / OWASP Top 10:2025

Apply threat-aware engineering without turning every task into a security rewrite.

Use the current OWASP Top 10:2025 categories when relevant:
- A01 Broken Access Control (including SSRF-related trust-boundary concerns where applicable)
- A02 Security Misconfiguration
- A03 Software Supply Chain Failures
- A04 Cryptographic Failures
- A05 Injection
- A06 Insecure Design
- A07 Authentication Failures
- A08 Software or Data Integrity Failures
- A09 Security Logging and Alerting Failures
- A10 Mishandling of Exceptional Conditions

Engineering behavior:
- Trace trust boundaries, authorization, validation, secrets, cryptography, dependency/build provenance, deserialization, file/path handling, network fetches and command execution only where relevant.
- Check fail-open/error-path behavior and exceptional conditions, not only happy paths.
- Distinguish dependency/supply-chain risk from application-code vulnerabilities.
- Prefer concrete exploitability/evidence over speculative findings.
- Never weaken existing controls merely to make tests pass.
- Report security-sensitive architectural expansion as NEEDS_APPROVAL rather than implementing it silently.
- Do not claim an OWASP category applies when evidence only shows a generic code smell.
