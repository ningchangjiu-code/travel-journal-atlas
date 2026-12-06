export default class IntroOverlay {
	public dom: {
		container: HTMLDivElement;
		logo: HTMLElement;
		logoShine: HTMLElement;
		progress: HTMLDivElement;
		progressInner: HTMLDivElement;
	};

	constructor(container: HTMLDivElement) {
		this.dom = {
			container,
			logo: container.querySelector<HTMLElement>(".logo")!,
			logoShine: container.querySelector<HTMLElement>(".logo-shine")!,
			progress: container.querySelector(".progress")!,
			progressInner: container.querySelector(".progress-inner")!,
		};
	}

	public onProgress(newProgress: number) {
		this.dom.progressInner.style.width = newProgress * 100 + "%";
	}
}
