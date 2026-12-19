// Lints the Oystehr spec files in this directory with the repo's own rules, from
// packages/eslint-plugin-ottehr. Run it with `npm run lint:config`.
//
// The rules go by a spec file's top-level keys rather than its name, so they cover zambdas and roles
// wherever a deployment defines them: oystehr-core/, billing-app-core/, oystehr/ or oystehr/env/<env>/.
module.exports = {
  root: true,
  parser: require.resolve('eslint-plugin-ottehr/json-parser'),
  plugins: ['ottehr'],
  rules: {
    // Every zambda says who may invoke it, so nobody ships one that no role can call.
    'ottehr/zambda-access': 'error',
    // Roles get their zambdas from each zambda's `access`, never from a wildcard or a hand-kept list.
    'ottehr/role-zambda-grants': 'error',
  },
};
