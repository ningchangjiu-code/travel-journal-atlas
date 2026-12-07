import type { Vector2 } from "three";
import type Flipbook from "./flipbook";

type BookSurface = {
	id: string;
	source: string;
};

type BookMessage = {
	type: string;
	bookId: string;
	pageIndex?: number;
	pageCount?: number;
	updateId?: string;
	source?: string;
	surfaces?: BookSurface[];
};

type AdapterOptions = {
	container: HTMLDivElement;
	Flipbook: typeof Flipbook;
	Vector2: typeof Vector2;
	postMessage: (message: Record<string, unknown>) => void;
};

function isBookMessage(value: unknown): value is BookMessage {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const message = value as Record<string, unknown>;
	if (typeof message.type !== "string" || !/^(INIT_BOOK|UPDATE_BOOK|UPDATE_PAGE|TURN_PAGE|PAUSE_BOOK|RESUME_BOOK)$/.test(message.type)) return false;
	if (typeof message.bookId !== "string" || !/^[a-z0-9-]{1,96}$/i.test(message.bookId)) return false;
	if (message.pageIndex !== undefined) {
		const maxIndex = message.type === "UPDATE_PAGE" ? 503 : 249;
		if (!Number.isInteger(message.pageIndex) || (message.pageIndex as number) < 0 || (message.pageIndex as number) > maxIndex) return false;
	}
	if (message.pageCount !== undefined && (!Number.isInteger(message.pageCount) || (message.pageCount as number) < 1 || (message.pageCount as number) > 250)) return false;
	if (message.updateId !== undefined && (typeof message.updateId !== "string" || !/^[a-z0-9-]{1,40}$/.test(message.updateId))) return false;
	if (message.source !== undefined && (typeof message.source !== "string" || message.source.length > 4096)) return false;
	if (message.surfaces !== undefined && (!Array.isArray(message.surfaces) || message.surfaces.length < 1 || message.surfaces.length > 250)) return false;
	return !Array.isArray(message.surfaces) || message.surfaces.every((surface) =>
		!!surface && typeof surface.id === "string" && /^[a-z0-9-]{1,96}$/i.test(surface.id)
		&& typeof surface.source === "string" && surface.source.length <= 4096);
}

function validTextureUrl(value: string): boolean {
	if (value.startsWith("data:image/")) return value.length < 16 * 1024 * 1024;
	try {
		const url = new URL(value, window.location.href);
		return url.origin === window.location.origin && (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "blob:");
	} catch {
		return false;
	}
}

export function initializeBookAdapter(options: AdapterOptions): void {
	let bookId = "";
	let book: Flipbook | undefined;
	let lastPublishedPage = -1;
	let ready = false;
	let animationFrame = 0;

	function publish(type: string, extra: Record<string, unknown> = {}): void {
		if ((!bookId && type !== "BOOK_LOADED") || window.parent === window) return;
		options.postMessage({ type, bookId, ...extra });
	}

	function localAsset(path: string): string {
		return new URL(path, window.location.href).href;
	}

	function render(surfaces: BookSurface[], nextBookId: string): void {
		if (!surfaces.every(({ source }) => validTextureUrl(source))) {
			publish("BOOK_ERROR", { message: "手账页的纹理地址无效" });
			return;
		}
		if (surfaces.length < 1 || surfaces.length > 250) {
			publish("BOOK_ERROR", { message: "手账页没有正确配成纸张正反面" });
			return;
		}

		const skipIntro = ready;
		if (book) {
			book.dispose();
			book = undefined;
		}
		cancelAnimationFrame(animationFrame);
		bookId = nextBookId;
		lastPublishedPage = -1;
		ready = false;

		const texturePages = surfaces.map(({ source }) => source);
		const contentPageCount = texturePages.length;
		const interior = localAsset("page.svg");
		const cover = localAsset("cover.svg");
		const allPages = [
			cover,
			interior,
			...texturePages.flatMap((source) => [source, interior]),
			interior,
			cover,
		];
		const edgeCoverLR = localAsset("edge.svg");
		const edgeCoverTB = localAsset("edge.svg");
		const edgeSpineTB = localAsset("edge.svg");
		const spine = localAsset("spine.svg");

		book = new options.Flipbook({
			containerEl: options.container,
			pageWidth: 764,
			pageHeight: 1080,
			coverThickness: 5,
			pageRootThickness: 5,
			pageThickness: 1,
			coverMarginX: 8,
			coverMarginY: 10,
			pageEdgeColor: 0xb1a283,
			bookPageCount: contentPageCount,
			skipIntro,
			textureUrls: {
				pages: allPages,
				spineInner: spine,
				spineOuter: spine,
				coverEdgeTB: edgeCoverTB,
				coverEdgeLR: edgeCoverLR,
				spineEdgeTB: edgeSpineTB,
				spineEdgeLR: edgeCoverTB,
				desk: localAsset("desk.svg"),
			},
			pageActiveAreas: allPages.map((_, faceIndex) => ({
				faceIndex,
				top: 0,
				left: 0,
				width: 1,
				height: 1,
				preserveDefaultCursor: true,
			})),
			onTexturesLoaded: () => {
				publish("BOOK_TEXTURES_READY");
				for (const source of surfaces.map(({ source }) => source)) {
					if (source.startsWith("blob:")) URL.revokeObjectURL(source);
				}
			},
			onPageChange: (pageIndex) => {
				if (!ready || pageIndex === lastPublishedPage) return;
				lastPublishedPage = pageIndex;
				publish("PAGE_CHANGED", { pageIndex, pageCount: contentPageCount });
			},
		});

		animationFrame = requestAnimationFrame(function announceReady(): void {
			if (document.querySelector<HTMLElement>(".intro-overlay")?.style.display === "none") {
				ready = true;
				const pageIndex = book?.getCurrentPageIndex() ?? 0;
				lastPublishedPage = pageIndex;
				publish("BOOK_READY", { pageIndex, pageCount: contentPageCount });
				return;
			}
			animationFrame = requestAnimationFrame(announceReady);
		});
	}

	function handleMessage(event: MessageEvent<unknown>): void {
		if (event.origin !== window.location.origin || event.source !== window.parent || !isBookMessage(event.data)) return;
		const message = event.data;
		if (message.type === "INIT_BOOK" || message.type === "UPDATE_BOOK") {
			if (message.surfaces) render(message.surfaces, message.bookId);
			else publish("BOOK_ERROR", { message: "没有收到要装订的手账页面" });
			return;
		}
		if (!book || message.bookId !== bookId) return;
		if (message.type === "UPDATE_PAGE" && message.pageIndex !== undefined && message.source && validTextureUrl(message.source)) {
			const updateId = message.updateId;
			book.updatePageTexture(message.pageIndex, message.source, () => {
				publish("PAGE_TEXTURE_READY", { pageIndex: message.pageIndex, updateId });
			});
			return;
		}
		if (message.type === "PAUSE_BOOK") {
			book.pause();
			return;
		}
		if (message.type === "RESUME_BOOK") {
			book.resume();
			return;
		}
		if (message.type === "TURN_PAGE" && message.pageIndex !== undefined && ready) {
			void book.turnToPage(message.pageIndex);
		}
	}

	function publishClickedPage(event: MouseEvent): void {
		if (!book || !ready || !(event.target instanceof Element)) return;
		const canvas = options.container.querySelector("canvas.flipbook-canvas");
		if (!canvas || !canvas.contains(event.target)) return;
		const bounds = canvas.getBoundingClientRect();
		const position = new options.Vector2(
			(event.clientX - bounds.left) / bounds.width * 2 - 1,
			-((event.clientY - bounds.top) / bounds.height * 2 - 1),
		);
		const hit = book.getActiveAreaAt(position);
		if (!hit) return;
		publish("PAGE_CLICK", { pageIndex: Math.max(0, Math.min(Math.max(0, book.getPageCount() - 1), hit.faceIndex - 2)) });
	}

	window.addEventListener("message", handleMessage);
	options.container.addEventListener("click", publishClickedPage);
	window.addEventListener("pagehide", () => {
		cancelAnimationFrame(animationFrame);
		window.removeEventListener("message", handleMessage);
		options.container.removeEventListener("click", publishClickedPage);
		book?.dispose();
	}, { once: true });

	publish("BOOK_LOADED");
}
