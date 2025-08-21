import { IInputs, IOutputs } from "./generated/ManifestTypes";

export class PdfViewer implements ComponentFramework.StandardControl<IInputs, IOutputs> {
	private root!: HTMLDivElement;
	private frame!: HTMLIFrameElement;
	private overlay!: HTMLDivElement;

	private objUrl: string | null = null;
	private lastSig: string | null = null;

	public init(
		context: ComponentFramework.Context<IInputs>,
		notifyOutputChanged: () => void,
		state: ComponentFramework.Dictionary,
		container: HTMLDivElement
	): void {
		// CRITICAL: Enable container resize tracking
		context.mode.trackContainerResize(true);

		// Make sure the host has a measurable box
		container.style.position = "relative";
		container.style.width = "100%";
		container.style.height = "100%";

		this.root = document.createElement("div");
		this.root.className = "pcf-root";
		// Ensure root takes full container space
		this.root.style.width = "100%";
		this.root.style.height = "100%";
		this.root.style.position = "relative";

		this.overlay = document.createElement("div");
		this.overlay.className = "pcf-overlay";
		this.overlay.textContent = "Loading…";
		this.overlay.style.position = "absolute";
		this.overlay.style.top = "0";
		this.overlay.style.left = "0";
		this.overlay.style.width = "100%";
		this.overlay.style.height = "100%";
		this.overlay.style.display = "flex";
		this.overlay.style.alignItems = "center";
		this.overlay.style.justifyContent = "center";
		this.overlay.style.backgroundColor = "rgba(255, 255, 255, 0.8)";
		this.overlay.style.zIndex = "1000";
		this.root.appendChild(this.overlay);

		this.frame = document.createElement("iframe");
		this.frame.className = "pcf-frame";
		this.frame.title = "PDF Viewer";
		// IMPORTANT: do NOT set sandbox; it can break the native PDF UI.
		
		// Use percentage-based sizing for responsive behavior
		this.frame.style.width = "100%";
		this.frame.style.height = "100%";
		this.frame.style.border = "none";
		this.frame.style.display = "block";
		
		this.frame.addEventListener("load", () => {
			console.info("[PdfViewer] iframe loaded successfully");
			this.overlay.style.display = "none";
			
			// Check if PDF actually rendered after a delay
			setTimeout(() => {
				try {
					const frameDoc = this.frame.contentDocument || this.frame.contentWindow?.document;
					if (frameDoc && frameDoc.body) {
						console.info("[PdfViewer] PDF content verified");
					}
				} catch (e) {
					// Expected for cross-origin iframes
				}
			}, 1000);
		});
		
		this.frame.addEventListener("error", (e) => {
			console.error("[PdfViewer] iframe error", e);
			this.overlay.textContent = "Viewer error";
			this.overlay.style.display = "flex";
		});
		
		this.root.appendChild(this.frame);
		container.appendChild(this.root);
		console.info("[PdfViewer] init complete");

		// Force an initial evaluation so users see logs immediately
		try { 
			this.updateView(context); 
		} catch (e) { 
			console.error("[PdfViewer] initial update failed", e); 
		}
	}

	public updateView(context: ComponentFramework.Context<IInputs>): void {
		// Use PCF framework's allocated dimensions
		this.updateDimensionsFromContext(context);
		
		const rawUrlInput = (context.parameters.pdfUrl.raw ?? "").trim();
		const b64Raw = (context.parameters.pdfBase64.raw ?? "").trim();

		console.info("[PdfViewer] updateView called", {
			hasUrl: !!rawUrlInput,
			hasBase64: !!b64Raw,
			allocatedWidth: context.mode.allocatedWidth,
			allocatedHeight: context.mode.allocatedHeight
		});

		if (!rawUrlInput && !b64Raw) {
			this.clear();
			this.overlay.textContent = "No PDF";
			this.overlay.style.display = "flex";
			console.info("[PdfViewer] no inputs → cleared");
			return;
		}

		// Treat url as valid only if it looks like a PDF (avoid defaults like "val")
		const useUrl = this.isLikelyPdfUrl(rawUrlInput);
		const sig = useUrl ? `url:${rawUrlInput}` : `b64:${b64Raw.length}`;
		if (sig === this.lastSig) {
			console.info("[PdfViewer] inputs unchanged → skip", { sig });
			return;
		}
		this.lastSig = sig;

		// Show overlay while switching
		this.overlay.style.display = "flex";
		this.overlay.textContent = useUrl ? "Loading from URL…" : "Loading from base64…";

		try {
			let src: string;

			if (useUrl) {
				// Accept https://, blob:, or data:application/pdf;base64,...
				src = rawUrlInput;
				console.info("[PdfViewer] using URL src");
			} else {
				const clean = this.extractBase64(b64Raw);
				// Use data URL - this was working before
				src = `data:application/pdf;base64,${clean}`;
				console.info("[PdfViewer] using data URL src", { 
					b64Len: clean.length, 
					startsWithJVBERi0: clean.startsWith("JVBERi0") 
				});
			}

			// Hint Chromium to fit width (use 'page-fit' for height fit)
			const zoom = "zoom=page-width";
			this.frame.src = src.includes("#") ? `${src}&${zoom}` : `${src}#${zoom}`;
			console.info("[PdfViewer] frame src set");
			
		} catch (e) {
			console.error("[PdfViewer] PDF load failed", e);
			this.clear();
			this.overlay.textContent = "Unable to load PDF";
			this.overlay.style.display = "flex";
		}
	}

	// Update dimensions using PCF framework's allocated dimensions
	private updateDimensionsFromContext(context: ComponentFramework.Context<IInputs>): void {
		const allocatedWidth = context.mode.allocatedWidth;
		const allocatedHeight = context.mode.allocatedHeight;
		
		// Only apply explicit dimensions if the framework provides them
		if (allocatedWidth && allocatedWidth > 0) {
			this.root.style.width = allocatedWidth + "px";
			console.info("[PdfViewer] Applied allocated width:", allocatedWidth);
		}
		
		if (allocatedHeight && allocatedHeight > 0) {
			this.root.style.height = allocatedHeight + "px";
			console.info("[PdfViewer] Applied allocated height:", allocatedHeight);
		} else if (allocatedHeight === -1) {
			// -1 means no height limit, let it grow naturally
			this.root.style.height = "auto";
			this.root.style.minHeight = "400px"; // Reasonable minimum
			console.info("[PdfViewer] No height limit (-1), using auto height");
		}
		
		// Log current dimensions for debugging
		console.info("[PdfViewer] Dimensions updated:", {
			allocatedWidth,
			allocatedHeight
		});
	}

	public getOutputs(): IOutputs { 
		return {}; 
	}

	public destroy(): void {
		if (this.objUrl) URL.revokeObjectURL(this.objUrl);
		console.info("[PdfViewer] destroy");
	}

	// --- helpers ---

	private clear() {
		if (this.objUrl) { 
			URL.revokeObjectURL(this.objUrl); 
			this.objUrl = null; 
		}
		this.frame.removeAttribute("src");
		this.lastSig = null;
	}

	private extractBase64(input: string): string {
		const s = input.startsWith("data:") ? input.slice(input.indexOf(",") + 1) : input;
		let b = s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
		const pad = b.length % 4; 
		if (pad) b += "=".repeat(4 - pad);
		return b;
	}

	private base64ToBlob(b64: string, type: string): Blob {
		// Chunked decode to reduce peak memory
		const sliceSize = 8192;
		let byteChars: string;
		try { 
			byteChars = atob(b64); 
		} catch { 
			throw new Error("Invalid base64"); 
		}
		const bytesLength = byteChars.length;
		const slicesCount = Math.ceil(bytesLength / sliceSize);
		const byteArrays = new Array<Uint8Array>(slicesCount);
		for (let i = 0; i < slicesCount; i++) {
			const begin = i * sliceSize;
			const end = Math.min(begin + sliceSize, bytesLength);
			const slice = byteChars.slice(begin, end);
			const nums = new Array<number>(slice.length);
			for (let j = 0; j < slice.length; j++) nums[j] = slice.charCodeAt(j);
			byteArrays[i] = new Uint8Array(nums);
		}
		return new Blob(byteArrays, { type });
	}

	private isLikelyPdfUrl(url: string): boolean {
		if (!url) return false;
		if (url === "val") return false; // harness default placeholder
		if (url.startsWith("blob:")) return true;
		if (url.toLowerCase().startsWith("data:application/pdf")) return true;
		if (/^https?:\/\//i.test(url) && /\.pdf(\b|\?|#)/i.test(url)) return true;
		return false;
	}
}