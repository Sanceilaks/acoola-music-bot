import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import stylistic from "@stylistic/eslint-plugin";
import react from "@eslint-react/eslint-plugin";
import globals from "globals";
import ts from "typescript-eslint";

const codeFiles = ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"];
const typeScriptFiles = ["**/*.{ts,mts,cts,tsx}"];
const reactFiles = ["**/*.{jsx,tsx}", "src/client/**/*.{js,ts}"];

const arrowDeclaration = {
	selector: ":matches(VariableDeclaration:has(> VariableDeclarator[init.type='ArrowFunctionExpression']), ExportNamedDeclaration:has(> VariableDeclaration > VariableDeclarator[init.type='ArrowFunctionExpression']))"
};

const typeOrInterfaceSelector = ":matches(TSTypeAliasDeclaration, TSInterfaceDeclaration)";

const typeOrInterfaceDeclaration = {
	selector: `${typeOrInterfaceSelector}, :matches(ExportNamedDeclaration, ExportDefaultDeclaration):has(> ${typeOrInterfaceSelector})`
};

const typeDeclarations = [
	typeOrInterfaceDeclaration,
	{ selector: "TSEnumDeclaration, ExportNamedDeclaration:has(> TSEnumDeclaration)" }
];

const multilineTypeDeclaration = {
	...typeOrInterfaceDeclaration,
	lineMode: "multiline"
};

const standaloneExport = {
	selector: "ExportNamedDeclaration[declaration=null], ExportAllDeclaration, ExportDefaultDeclaration[declaration.type='Identifier']"
};

const multilineVariables = ["multiline-const", "multiline-let"];

export default defineConfig(
	{
		ignores: [
			"**/node_modules/**",
			"**/.repos/**",
			"**/.cache/**",
			"**/.runtime/**",
			"**/build/**",
			"**/dist/**",
			"**/out/**",
			"**/coverage/**",
			"ydls-helper/target/**",
			"src/client/assets/credit-assets.ts",
			"src/server/intro-asset.ts",
			"src/server/logo-url.ts"
		]
	},
	{
		files: codeFiles,
		extends: [js.configs.recommended],
		languageOptions: {
			globals: globals["shared-node-browser"]
		}
	},
	{
		files: typeScriptFiles,
		extends: ts.configs.recommended
	},
	{
		files: [
			"*.{js,mjs,cjs,ts,mts,cts}",
			"scripts/**/*.{js,mjs,cjs,ts,mts,cts}",
			"src/server/**/*.{js,mjs,cjs,ts,mts,cts}",
			"tests/**/*.{js,mjs,cjs,ts,mts,cts,tsx}"
		],
		languageOptions: {
			globals: { ...globals.node, Bun: "readonly" }
		}
	},
	{
		files: reactFiles,
		extends: [
			react.configs["recommended-typescript"]
		],
		rules: {
			"@eslint-react/set-state-in-effect": "off"
		},
		languageOptions: {
			globals: globals.browser,
			parserOptions: { ecmaFeatures: { jsx: true } }
		}
	},
	{
		...stylistic.configs.customize({
			indent: "tab",
			quotes: "double",
			semi: true,
			jsx: true,
			arrowParens: true,
			commaDangle: "never"
		}),
		files: codeFiles
	},
	{
		files: codeFiles,
		rules: {
			"no-cond-assign": "off",
			"no-fallthrough": "off",
			"curly": ["error", "multi"],
			"arrow-body-style": ["error", "as-needed"],
			"prefer-arrow-callback": ["error", { allowNamedFunctions: false }],
			"prefer-const": "error",
			"no-var": "error",
			"object-shorthand": ["error", "always"],
			"prefer-template": "error",
			"prefer-destructuring": [
				"warn",
				{
					VariableDeclarator: { array: true, object: true },
					AssignmentExpression: { array: false, object: false }
				},
				{ enforceForRenamedProperties: false }
			],
			"@stylistic/nonblock-statement-body-position": ["error", "below"],
			"@stylistic/implicit-arrow-linebreak": ["error", "below"],
			"@stylistic/brace-style": ["error", "1tbs", { allowSingleLine: false }],
			"@stylistic/indent": ["error", "tab", { SwitchCase: 1 }],
			"@stylistic/member-delimiter-style": [
				"error",
				{
					multiline: { delimiter: "semi", requireLast: true },
					singleline: { delimiter: "semi", requireLast: false }
				}
			],
			"@stylistic/padding-line-between-statements": [
				"error",
				{ blankLine: "always", prev: "import", next: "*" },
				{ blankLine: "any", prev: "import", next: "import" },
				{ blankLine: "always", prev: "*", next: ["const", "let"] },
				{ blankLine: "always", prev: ["const", "let"], next: "*" },
				{ blankLine: "any", prev: ["const", "let"], next: ["const", "let"] },
				{
					blankLine: "always",
					prev: "*",
					next: ["if", "for", "while", "do", "switch", "try", "function", "class"]
				},
				{
					blankLine: "always",
					prev: ["if", "for", "while", "do", "switch", "try", "function", "class"],
					next: "*"
				},
				{ blankLine: "always", prev: "*", next: ["return", "throw"] },
				{ blankLine: "always", prev: "*", next: typeDeclarations },
				{ blankLine: "always", prev: typeDeclarations, next: "*" },
				{ blankLine: "any", prev: typeDeclarations, next: typeDeclarations },
				{ blankLine: "always", prev: "*", next: multilineTypeDeclaration },
				{ blankLine: "always", prev: multilineTypeDeclaration, next: "*" },
				{ blankLine: "always", prev: "*", next: multilineVariables },
				{ blankLine: "always", prev: multilineVariables, next: "*" },
				{ blankLine: "always", prev: "*", next: arrowDeclaration },
				{ blankLine: "always", prev: arrowDeclaration, next: "*" },
				{
					blankLine: "always",
					prev: { selector: "SwitchCase[consequent.length>0]" },
					next: ["case", "default"]
				},
				{ blankLine: "always", prev: "*", next: standaloneExport },
				{ blankLine: "any", prev: standaloneExport, next: standaloneExport }
			]
		}
	}
);
