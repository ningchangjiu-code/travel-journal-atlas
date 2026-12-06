import { Vector2 } from "three";
import Flipbook from "./flipbook";
import { initializeBookAdapter } from "./daygrove-adapter";

const container = document.getElementById("flipbook-container");

if (!(container instanceof HTMLDivElement)) {
	throw new Error("The 3D book container is missing");
}

initializeBookAdapter({
	container,
	Flipbook,
	Vector2,
	postMessage: (message) => window.parent.postMessage(message, window.location.origin),
});
