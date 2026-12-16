const { defineConfig } = require("cz-git");

const types = [
	{
		value: "docs",
		name: "📝 docs: Documentation only changes",
		emoji: "📝",
		subject: "更新文档",
	},
	{
		value: "chore",
		name: "🔨 chore: Other changes that don't modify src or test files",
		emoji: "🔨",
		subject: "更新工程配置",
	},
];

const current = types.find(({ value }) => value === process.env.CZG_TYPE) || types[0];

module.exports = defineConfig({
	rules: {
		"type-enum": [2, "always", ["docs", "chore"]],
		"header-max-length": [2, "always", 100],
		"body-max-line-length": [2, "always", 100],
		"footer-max-line-length": [2, "always", 100],
	},
	prompt: {
		types,
		defaultType: current.value,
		defaultSubject: current.subject,
		useEmoji: true,
		confirmColorize: false,
		skipQuestions: ["type", "scope", "body", "breaking", "footerPrefix", "footer"],
		formatMessageCB: ({ subject }) => `${current.value}: ${current.emoji} ${subject}`,
	},
});
