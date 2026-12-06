import { defineConfig } from "vite";

export default defineConfig({
	base: "./",
	publicDir: "./public/img/daygrove",
	build: {
		outDir: "../../数字手账_美术与编辑器交付/web-editor/public/vendor/qbject-book",
		emptyOutDir: true,
		rollupOptions: {
			input: {
				index: "index.html",
				embedded: "embedded.html",
			},
		},
	},
	server: {
		host: "0.0.0.0",
	},
});
