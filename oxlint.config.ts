import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";

export default defineConfig({
  env: core.env,
  extends: [core, landmines],
  ignorePatterns: core.ignorePatterns,
  jsPlugins: landmines.jsPlugins,
  overrides: [
    {
      files: ["apps/app/dev.ts"],
      rules: { "typescript/no-unsafe-class-instance-assignment": "off" },
    },
    {
      files: ["**/*.test.ts", "scripts/deploy.ts"],
      rules: { "typescript/no-unsafe-type-assertion": "off" },
    },
  ],
  options: { typeAware: true },
  rules: {
    "func-style": ["error", "declaration", { allowArrowFunctions: true }],
    "landmines/no-explicit-return-types": "off",
    "no-use-before-define": ["error", { functions: false }],
    "typescript/strict-boolean-expressions": [
      "error",
      { allowNullableString: true },
    ],
  },
});
