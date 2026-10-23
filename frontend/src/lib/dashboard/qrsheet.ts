import { PDFDocument, rgb, StandardFonts, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';

export interface QrTable {
	label: string;
	code: string;
}

const MM = 72 / 25.4; // PDF points per millimetre
const A4 = { w: 210 * MM, h: 297 * MM };

/** URL printed on the table: permanent, short, opens the guest app. */
export function tableUrl(origin: string, code: string): string {
	return `${origin.replace(/\/$/, '')}/t/${code}`;
}

const TRANSLIT: Record<string, string> = { ğ: 'g', Ğ: 'G', ş: 's', Ş: 'S', ı: 'i', İ: 'I' };

/**
 * The standard PDF fonts only cover WinAnsi (German umlauts yes, Turkish ğ/ş/ı no). Transliterate
 * the common Turkish letters and replace anything else the font can't encode with '?'.
 */
export function pdfSafe(text: string, font: PDFFont): string {
	return [...text.normalize('NFC')]
		.map((ch) => TRANSLIT[ch] ?? ch)
		.map((ch) => {
			try {
				font.encodeText(ch);
				return ch;
			} catch {
				return '?';
			}
		})
		.join('');
}

/**
 * A4 sheets with 4 cards per page (2×2): QR code, table name, short URL and a de/en "scan to pay"
 * line. Cut along the light lines; one card per table.
 */
export async function buildQrSheet(
	restaurant: string,
	tables: QrTable[],
	origin: string
): Promise<Uint8Array> {
	const pdf = await PDFDocument.create();
	pdf.setTitle(`${restaurant} QR codes`);
	const font = await pdf.embedFont(StandardFonts.Helvetica);
	const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
	const cardW = A4.w / 2;
	const cardH = A4.h / 2;
	const ink = rgb(0.11, 0.106, 0.098);
	const muted = rgb(0.36, 0.345, 0.314);

	for (let i = 0; i < tables.length; i += 4) {
		const page = pdf.addPage([A4.w, A4.h]);
		// cut lines
		page.drawLine({
			start: { x: cardW, y: 0 },
			end: { x: cardW, y: A4.h },
			thickness: 0.3,
			color: rgb(0.85, 0.84, 0.8)
		});
		page.drawLine({
			start: { x: 0, y: cardH },
			end: { x: A4.w, y: cardH },
			thickness: 0.3,
			color: rgb(0.85, 0.84, 0.8)
		});
		for (let j = 0; j < 4 && i + j < tables.length; j++) {
			const t = tables[i + j];
			const x0 = (j % 2) * cardW;
			const y0 = A4.h - (Math.floor(j / 2) + 1) * cardH;
			const url = tableUrl(origin, t.code);
			const png = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 600 });
			const img = await pdf.embedPng(png);
			const size = 70 * MM;
			const cx = x0 + cardW / 2;
			const name = pdfSafe(restaurant.slice(0, 40), font);
			page.drawText(name, {
				x: cx - font.widthOfTextAtSize(name, 10) / 2,
				y: y0 + cardH - 18 * MM,
				size: 10,
				font,
				color: muted
			});
			const title = pdfSafe(t.label, bold);
			page.drawText(title, {
				x: cx - bold.widthOfTextAtSize(title, 22) / 2,
				y: y0 + cardH - 30 * MM,
				size: 22,
				font: bold,
				color: ink
			});
			page.drawImage(img, {
				x: cx - size / 2,
				y: y0 + cardH - 32 * MM - size,
				width: size,
				height: size
			});
			const line1 = 'Scannen & bezahlen  ·  Scan to pay';
			page.drawText(line1, {
				x: cx - bold.widthOfTextAtSize(line1, 12) / 2,
				y: y0 + 26 * MM,
				size: 12,
				font: bold,
				color: ink
			});
			const short = url.replace(/^https?:\/\//, '');
			page.drawText(short, {
				x: cx - font.widthOfTextAtSize(short, 8) / 2,
				y: y0 + 19 * MM,
				size: 8,
				font,
				color: muted
			});
		}
	}
	return pdf.save();
}

export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/pdf') {
	const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
	const a = Object.assign(document.createElement('a'), { href: url, download: filename });
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
