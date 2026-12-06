declare module "stats.js" {
	class Stats {
		dom: HTMLDivElement;
		constructor();
		showPanel(index: number): void;
		begin(): void;
		end(): void;
	}
	export default Stats;
}

declare module "three/examples/jsm/controls/OrbitControls" {
	import { OrbitControls } from "three/examples/jsm/controls/OrbitControls";
	export { OrbitControls };
}
