module.exports = {
  env: {
    es6: true,
    node: true,
  },
  parserOptions: {
    "ecmaVersion": 2018,
    "sourceType": "module",
  },
  extends: [
    "eslint:recommended",
    "google",
  ],
  rules: {
    "no-restricted-globals": ["error", "name", "length"],
    "prefer-arrow-callback": "error",
    "quotes": ["error", "double", {"allowTemplateLiterals": true}],
  },
  overrides: [
    {
      files: [
        "print-mode/**/*.js",
        "central-artwork*.js",
        "central-media-settings*.js",
        "wayfinder/**/*.js",
        "helpers/**/*.js",
        "bible-*.js",
        "scripts/wayfinder-bundles.js",
        "scripts/compare-next-steps.mjs",
        "studio/**/*.js",
        "groups/**/*.js",
        "approvals/**/*.js",
        "reporting/**/*.js",
        "next-steps/**/*.js",
        "conversations/**/*.js",
        "social-optin/**/*.js",
        "livestream-thumbnail/**/*.js",
        "scripts/generate-studio-image.mjs",
        "scripts/refine-studio-image.mjs",
      ],
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: "module",
      },
      rules: {
        "require-jsdoc": "off",
      },
    },
    {
      files: ["**/*.spec.*"],
      env: {
        mocha: true,
      },
      rules: {},
    },
  ],
  globals: {},
};
