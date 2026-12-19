const { defineConfig } = require("cz-git");

const types = [
	{
		value: "docs",
		name: "📝 docs: Documentation only changes",
		emoji: "📝",
	},
	{
		value: "chore",
		name: "🔨 chore: Other changes that don't modify src or test files",
		emoji: "🔨",
	},
];

module.exports = defineConfig({
	rules: {
		"type-enum": [2, "always", ["docs", "chore"]],
		"header-max-length": [2, "always", 100],
		"body-max-line-length": [2, "always", 100],
		"footer-max-line-length": [2, "always", 100],
	},
	prompt: {
		types,
		defaultSubject: "update content",
		useEmoji: true,
		confirmColorize: false,
		skipQuestions: ["scope", "body", "breaking", "footerPrefix", "footer"],
		formatMessageCB: ({ type, emoji, subject }) => `${type}: ${emoji} ${subject}`,
	},
});
