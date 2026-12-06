import "./style.css";
import Flipbook from "./flipbook";

declare global {
	interface Window {
		flipbook: Flipbook;
	}
}

document.addEventListener("DOMContentLoaded", () => {
	const containerEl = document.getElementById("flipbook-container");

	const pageWidth = 764;
	const pageHeight = 1080;
	if (!containerEl) {
		console.error("No container element found");
		return;
	}

	const _url = (path: string) =>
		new URL("../" + path.replace(/^\/+/, ""), import.meta.url).href;

	window.flipbook = new Flipbook({
		containerEl,
		textureUrls: {
			pages: [
				_url("/cover.svg"),
				_url("/page.svg"),
				_url("/page.svg"),
				_url("/page.svg"),
				_url("/page.svg"),
				_url("/cover.svg"),
			],
			spineInner: _url("/spine.svg"),
			spineOuter: _url("/spine.svg"),
			coverEdgeTB: _url("/edge.svg"),
			coverEdgeLR: _url("/edge.svg"),
			spineEdgeTB: _url("/edge.svg"),
			spineEdgeLR: _url("/edge.svg"),
			desk: _url("/desk.svg"),
		},
		pageEdgeColor: 0xb1a283,
		pageWidth,
		pageHeight,
		coverThickness: 5,
		pageRootThickness: 5,
		pageThickness: 1,
		coverMarginX: 8,
		coverMarginY: 10,
		pageActiveAreas: [],
	});
});
