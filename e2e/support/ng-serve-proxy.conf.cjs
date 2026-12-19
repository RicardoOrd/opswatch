// Proxy of `ng serve` for the tests: /api goes to the application under test. It does not rewrite the Origin, so the
// requests reach the application as http://localhost:4200 (which opswatch.security.cors.allowed-origins must list).
module.exports = {
  '/api': {
    target: process.env.E2E_APP_URL || 'http://localhost:8080',
    secure: false,
  },
};
