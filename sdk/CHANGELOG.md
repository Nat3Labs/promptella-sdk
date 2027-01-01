# Changelog

## 1.0.7

- Redact authorization, cookie, API-key, token, and secret headers in request events.
- Mask the API key from internal configuration snapshots.
- Require HTTPS base URLs without embedded credentials, query strings, or fragments.
  Use the final API endpoint: authenticated requests no longer follow redirects.
- Return raw successful response text when the API responds with non-JSON content,
  and return an empty object for empty successful responses.
- Abort the underlying fetch when the configured timeout expires.
- Add SDK regression tests for credential handling, transport validation, response
  parsing, and request timeouts.
