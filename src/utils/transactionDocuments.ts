import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { CustomerVendor, Order, Payment } from '../types/farm';
import type { FarmInfo, GeneralSettings } from '../types/farmConfig';
import { formatDisplayDate } from './farmCalculations';
import { numberToWordsNaira } from './numberToWords';
import type { InvoicePaymentStatus } from './invoiceStatus';

const GREEN: [number, number, number] = [22, 101, 73];
const INK: [number, number, number] = [30, 41, 59];
const MUTED: [number, number, number] = [100, 116, 139];

GlobalWorkerOptions.workerSrc = workerSrc;

type Rgb = [number, number, number];

function hexToRgb(value: string | undefined, fallback: Rgb): Rgb {
  const normalized = value?.trim().replace(/^#/, '');
  if (!normalized || !/^[0-9a-f]{6}$/i.test(normalized)) return fallback;
  return [parseInt(normalized.slice(0, 2), 16), parseInt(normalized.slice(2, 4), 16), parseInt(normalized.slice(4, 6), 16)];
}

function documentPalette(settings: GeneralSettings) {
  const primary = hexToRgb(settings.documentPrimaryColor, GREEN);
  const accent = hexToRgb(settings.documentAccentColor, [240, 253, 244]);
  return { primary: settings.documentTheme === 'minimal' ? INK : primary, accent, line: settings.documentTheme === 'minimal' ? [203, 213, 225] as Rgb : primary };
}

function deliverPdf(doc: jsPDF, filename: string, delivery: 'download' | 'print' | 'none' = 'download') {
  if (delivery === 'none') return;
  if (delivery === 'print') {
    doc.autoPrint();
    const url = doc.output('bloburl');
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  doc.save(filename);
}

async function deliverPdfAsImage(doc: jsPDF, filename: string): Promise<void> {
  const pdf = await getDocument({ data: new Uint8Array(doc.output('arraybuffer')) }).promise;
  const renderedPages: HTMLCanvasElement[] = [];
  let width = 0;
  let height = 0;
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 3 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The document image could not be created.');
    await page.render({ canvasContext: context, viewport }).promise;
    const compacted = compactImageCanvas(canvas);
    renderedPages.push(compacted);
    width = Math.max(width, compacted.width);
    height += compacted.height;
  }
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const outputContext = output.getContext('2d');
  if (!outputContext) throw new Error('The document image could not be created.');
  outputContext.imageSmoothingEnabled = true;
  outputContext.imageSmoothingQuality = 'high';
  outputContext.fillStyle = '#ffffff';
  outputContext.fillRect(0, 0, width, height);
  let offset = 0;
  renderedPages.forEach((canvas) => {
    outputContext.drawImage(canvas, 0, offset);
    offset += canvas.height;
  });
  const phoneWidth = Math.min(1440, output.width);
  const phoneCanvas = phoneWidth === output.width ? output : document.createElement('canvas');
  if (phoneCanvas !== output) {
    phoneCanvas.width = phoneWidth;
    phoneCanvas.height = Math.round(output.height * (phoneWidth / output.width));
    const phoneContext = phoneCanvas.getContext('2d');
    if (!phoneContext) throw new Error('The document image could not be created.');
    phoneContext.imageSmoothingEnabled = true;
    phoneContext.imageSmoothingQuality = 'high';
    phoneContext.drawImage(output, 0, 0, phoneCanvas.width, phoneCanvas.height);
  }
  const blob = await new Promise<Blob | null>((resolve) => phoneCanvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The document image could not be created.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function compactImageCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const context = source.getContext('2d');
  if (!context) throw new Error('The document image could not be created.');
  const pixels = context.getImageData(0, 0, source.width, source.height).data;
  const contentRows: number[] = [];
  for (let y = 0; y < source.height; y += 1) {
    let hasContent = false;
    for (let x = 0; x < source.width; x += 4) {
      const index = (y * source.width + x) * 4;
      if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) {
        hasContent = true;
        break;
      }
    }
    if (hasContent) contentRows.push(y);
  }
  if (contentRows.length === 0) return source;
  const bands: Array<[number, number]> = [];
  let bandStart = contentRows[0];
  let previous = contentRows[0];
  for (const row of contentRows.slice(1)) {
    if (row - previous > 48) {
      bands.push([bandStart, previous + 1]);
      bandStart = row;
    }
    previous = row;
  }
  bands.push([bandStart, previous + 1]);
  const gap = 24;
  const padding = 32;
  const compacted = document.createElement('canvas');
  compacted.width = source.width;
  compacted.height = bands.reduce((total, [start, end]) => total + (end - start), 0) + Math.max(0, bands.length - 1) * gap + padding * 2;
  const compactedContext = compacted.getContext('2d');
  if (!compactedContext) throw new Error('The document image could not be created.');
  compactedContext.fillStyle = '#ffffff';
  compactedContext.fillRect(0, 0, compacted.width, compacted.height);
  let destinationY = padding;
  for (const [start, end] of bands) {
    compactedContext.drawImage(source, 0, start, source.width, end - start, 0, destinationY, source.width, end - start);
    destinationY += end - start + gap;
  }
  return compacted;
}

function money(amount: number, settings: GeneralSettings) {
  const symbol = settings.currencySymbol || '₦';
  const label = symbol === '₦' ? 'NGN ' : `${symbol} `;
  return `${label}${(Number.isFinite(amount) ? amount : 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fileNamePart(value: string | undefined, fallback: string) {
  const cleaned = value?.trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function addFarmHeader(doc: jsPDF, farm: FarmInfo, title: string, reference: string, settings: GeneralSettings) {
  const palette = documentPalette(settings);
  const name = farm.farmName?.trim() || 'Farm';
  if (farm.logoBase64) {
    try {
      const format = farm.logoBase64.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(farm.logoBase64, format, 14, 12, 24, 20, undefined, 'SLOW');
    } catch {
      // Ignore an old or unsupported logo and keep the document usable.
    }
  }
  const textX = farm.logoBase64 ? 43 : 14;
  const availableNameWidth = farm.logoBase64 ? 91 : 120;
  doc.setTextColor(...palette.primary);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const nameLines = doc.splitTextToSize(name, availableNameWidth).slice(0, 2);
  doc.text(nameLines, textX, 17);
  let y = 17 + nameLines.length * 6;
  const motto = farm.motto?.trim();
  if (motto) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    const mottoLines = doc.splitTextToSize(motto, availableNameWidth).slice(0, 1);
    doc.text(mottoLines, textX, y);
    y += 4;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  const headquarters = farm.headquartersAddress || farm.address;
  const subAddress = farm.subAddress?.trim();
  doc.setFontSize(7.5);
  const headerAddressLines = [headquarters, subAddress].filter((value) => value?.trim());
  headerAddressLines.forEach((address, index) => {
    const label = index === 0 ? 'HQ: ' : 'Branch: ';
    const addressLines = doc.splitTextToSize(`${label}${address}`, availableNameWidth).slice(0, 2);
    doc.text(addressLines, textX, y);
    y += addressLines.length * 3.5;
  });
  const mobile = farm.mobile || farm.phone;
  const contactLines = [mobile, farm.email].filter((value) => value?.trim());
  doc.setFontSize(7.5);
  contactLines.forEach((line, index) => {
    const label = index === 0 ? 'Mobile: ' : 'Email: ';
    doc.text(doc.splitTextToSize(`${label}${line}`, 80).slice(0, 1), 196, 35 + index * 4, { align: 'right' });
  });

  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(title.toUpperCase(), 196, 17, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(reference, 196, 24, { align: 'right' });
  doc.setTextColor(...MUTED);
  doc.text(formatDisplayDate(new Date().toISOString().slice(0, 10), settings.dateFormat), 196, 30, { align: 'right' });
  doc.setDrawColor(...palette.line);
  doc.setLineWidth(0.7);
  doc.line(14, 49, 196, 49);
}

function addFarmWatermark(doc: jsPDF, farm: FarmInfo) {
  if (!farm.logoBase64) return;
  try {
    const format = farm.logoBase64.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    // Draw after the content so white table/panel fills cannot hide the mark.
    // The low opacity keeps text readable while making the logo clearly visible.
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ opacity: 0.16 }));
    doc.addImage(farm.logoBase64, format, 64, 108, 82, 82, undefined, 'SLOW');
    doc.restoreGraphicsState();
  } catch {
    // Ignore an old or unsupported logo and keep the document usable.
  }
}

function addFooter(doc: jsPDF, label: string) {
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    const height = doc.internal.pageSize.getHeight();
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(14, height - 16, 196, height - 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(label, 14, height - 10);
    doc.text(`Page ${page} of ${pageCount}`, 196, height - 10, { align: 'right' });
  }
}

export function downloadInvoicePdf(input: {
  order: Order;
  customer?: CustomerVendor;
  farm: FarmInfo;
  settings: GeneralSettings;
  settlement: InvoicePaymentStatus;
  delivery?: 'download' | 'print' | 'none';
}) {
  const { order, customer, farm, settings, settlement, delivery = 'download' } = input;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const palette = documentPalette(settings);
  const isReturn = order.orderType === 'Return';
  const isPurchase = order.orderType === 'Purchase' || (order.orderType === 'Other' && order.partyType === 'supplier');
  const title = isReturn ? 'Credit Note' : isPurchase ? 'Purchase Invoice' : 'Sales Invoice';
  const reference = order.invoiceId || `#${order.purchaseId}`;
  const partyFileName = fileNamePart(customer?.companyName, isPurchase ? 'Supplier' : 'Customer');
  const documentFileName = `${partyFileName}_${title.replace(/\s+/g, '_')}_${fileNamePart(reference, 'Invoice')}`;
  addFarmHeader(doc, farm, title, reference, settings);

  const partyLabel = isPurchase ? 'SUPPLIER' : 'BILL TO';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(partyLabel, 14, 58);
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(doc.splitTextToSize(customer?.companyName || 'Account not found', 75).slice(0, 2), 14, 65);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  const partyLines = [customer?.contactPerson, customer?.businessPhone || customer?.homePhone, customer?.address, customer?.city].filter((line) => line?.trim());
  doc.text(doc.splitTextToSize(partyLines.join('\n'), 78).slice(0, 4), 14, 72);

  doc.setFillColor(...palette.accent);
  doc.roundedRect(111, 55, 85, 30, 2, 2, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('ISSUE DATE', 117, 62);
  doc.text('DUE DATE', 117, 74);
  doc.text('STATUS', 158, 62);
  doc.text('TYPE', 158, 74);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...palette.primary);
  doc.text(formatDisplayDate(order.recordDate, settings.dateFormat), 117, 67);
  doc.text(formatDisplayDate(order.dueDate || order.recordDate, settings.dateFormat), 117, 79);
  doc.text(settlement.status.toUpperCase(), 158, 67);
  doc.text(order.orderType.toUpperCase(), 158, 79);

  autoTable(doc, {
    startY: 92,
    head: [['Description', 'Qty', 'Unit Price', 'Discount', 'Line Total']],
    body: order.items.map((item) => [item.productName, item.quantity.toLocaleString(), money(item.unitPrice, settings), money(item.discount, settings), money(item.totalPrice, settings)]),
    theme: 'grid',
    headStyles: { fillColor: palette.primary, textColor: 255, fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { textColor: INK, fontSize: 8, cellPadding: 3 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 0: { cellWidth: 82 }, 1: { halign: 'right', cellWidth: 18 }, 2: { halign: 'right', cellWidth: 27 }, 3: { halign: 'right', cellWidth: 25 }, 4: { halign: 'right', cellWidth: 30 } },
    margin: { left: 14, right: 14 },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 90;
  let y = lastY + 10;
  if (y > 235) { doc.addPage(); y = 24; }
  const subtotal = order.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const discounts = order.items.reduce((sum, item) => sum + item.discount, 0);
  const totalLabel = isReturn ? 'Credit total' : 'Invoice total';
  const totalRows: Array<[string, string]> = [
    ['Subtotal', money(subtotal, settings)],
    ['Discount', `- ${money(discounts, settings)}`],
    [totalLabel, money(order.totalAmount, settings)],
  ];
  if (!isReturn) {
    totalRows.push(['Paid', money(settlement.paid, settings)]);
    totalRows.push(['Balance due', money(settlement.outstanding, settings)]);
  }
  totalRows.forEach(([label, value], index) => {
    const isStrong = label === totalLabel || label === 'Balance due';
    doc.setFont('helvetica', isStrong ? 'bold' : 'normal');
    doc.setFontSize(isStrong ? 10 : 9);
    doc.setTextColor(...(label === 'Balance due' && settlement.outstanding > 0 ? [185, 28, 28] as [number, number, number] : INK));
    doc.text(label, 124, y + index * 6);
    doc.text(value, 196, y + index * 6, { align: 'right' });
  });
  y += totalRows.length * 6 + 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  const words = isReturn ? `Credit amount in words: ${numberToWordsNaira(order.totalAmount)}` : `Amount in words: ${numberToWordsNaira(order.totalAmount)}`;
  doc.text(doc.splitTextToSize(words, 175), 14, y);
  if (order.notes?.trim()) {
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...INK);
    doc.text('Notes', 14, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize(order.notes, 175), 14, y + 5);
  }
  addFarmWatermark(doc, farm);
  addFooter(doc, farm.motto?.trim() || 'Thank you for your business.');
  deliverPdf(doc, `${documentFileName}.pdf`, delivery);
  return doc;
}

export function downloadPaymentReceiptPdf(input: {
  payment: Payment;
  customer?: CustomerVendor;
  farm: FarmInfo;
  settings: GeneralSettings;
  delivery?: 'download' | 'print' | 'none';
}) {
  const { payment, customer, farm, settings, delivery = 'download' } = input;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const palette = documentPalette(settings);
  const reference = `RCPT-${String(payment.paymentId).padStart(6, '0')}`;
  const partyFileName = fileNamePart(customer?.companyName, 'Customer');
  const documentFileName = `${partyFileName}_Payment_Receipt_${fileNamePart(reference, 'Receipt')}`;
  addFarmHeader(doc, farm, payment.paymentType === 'refund' ? 'Bank Refund Record' : 'Payment Receipt', reference, settings);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(payment.paymentType === 'refund' ? 'REFUNDED TO' : 'RECEIVED FROM', 14, 60);
  doc.setFontSize(12);
  doc.setTextColor(...INK);
  doc.text(doc.splitTextToSize(customer?.companyName || 'Account not found', 115).slice(0, 2), 14, 68);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  const contact = [customer?.contactPerson, customer?.businessPhone || customer?.homePhone].filter(Boolean).join(' · ');
  if (contact) doc.text(doc.splitTextToSize(contact, 115), 14, 75);

  doc.setFillColor(...palette.accent);
  doc.roundedRect(132, 55, 64, 25, 2, 2, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(payment.paymentType === 'refund' ? 'AMOUNT REFUNDED' : 'AMOUNT RECEIVED', 138, 63);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...palette.primary);
  doc.text(money(payment.amountPaid, settings), 138, 73);

  const details = [
    ['Receipt number', reference],
    ['Payment date', formatDisplayDate(payment.paymentDate, settings.dateFormat)],
    ['Payment method', payment.paymentChannel],
  ];
  let y = 96;
  details.forEach(([label, value]) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED); doc.text(label, 14, y);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text(String(value || '—'), 60, y);
    y += 8;
  });

  const allocations = payment.allocations?.length
    ? payment.allocations.map((allocation) => [allocation.invoiceId, money(allocation.amount, settings)])
    : payment.purchaseId ? [[`Invoice #${payment.purchaseId}`, money(payment.amountPaid, settings)]] : [['Unallocated payment', money(payment.amountPaid, settings)]];
  const allocated = payment.allocations?.reduce((sum, allocation) => sum + allocation.amount, 0) ?? (payment.purchaseId ? payment.amountPaid : 0);
  if (allocated + 0.005 < payment.amountPaid) allocations.push(['Unallocated amount', money(payment.amountPaid - allocated, settings)]);
  autoTable(doc, {
    startY: y + 4,
    head: [['Applied to invoice', 'Amount']],
    body: allocations,
    theme: 'grid',
    headStyles: { fillColor: palette.primary, textColor: 255, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { textColor: INK, fontSize: 9, cellPadding: 3 },
    columnStyles: { 1: { halign: 'right', cellWidth: 50 } },
    margin: { left: 14, right: 14 },
  });
  const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(`Amount in words: ${numberToWordsNaira(payment.amountPaid)}`, 14, Math.min(lastY + 12, 260));
  addFarmWatermark(doc, farm);
  addFooter(doc, 'This receipt confirms payment received. Keep it for your records.');
  deliverPdf(doc, `${documentFileName}.pdf`, delivery);
  return doc;
}

export async function downloadInvoiceImage(input: {
  order: Order;
  customer?: CustomerVendor;
  farm: FarmInfo;
  settings: GeneralSettings;
  settlement: InvoicePaymentStatus;
}) {
  const { order, customer, farm, settings, settlement } = input;
  const isReturn = order.orderType === 'Return';
  const isPurchase = order.orderType === 'Purchase' || (order.orderType === 'Other' && order.partyType === 'supplier');
  const reference = order.invoiceId || `#${order.purchaseId}`;
  const partyFileName = fileNamePart(customer?.companyName, isPurchase ? 'Supplier' : 'Customer');
  const title = isReturn ? 'Credit Note' : isPurchase ? 'Purchase Invoice' : 'Sales Invoice';
  const documentFileName = `${partyFileName}_${title.replace(/\s+/g, '_')}_${fileNamePart(reference, 'Invoice')}`;
  const doc = downloadInvoicePdf({ order, customer, farm, settings, settlement, delivery: 'none' });
  await deliverPdfAsImage(doc, `${documentFileName}.png`);
}

export async function downloadPaymentReceiptImage(input: {
  payment: Payment;
  customer?: CustomerVendor;
  farm: FarmInfo;
  settings: GeneralSettings;
}) {
  const { payment, customer, farm, settings } = input;
  const reference = `RCPT-${String(payment.paymentId).padStart(6, '0')}`;
  const partyFileName = fileNamePart(customer?.companyName, 'Customer');
  const documentFileName = `${partyFileName}_Payment_Receipt_${fileNamePart(reference, 'Receipt')}`;
  const doc = downloadPaymentReceiptPdf({ payment, customer, farm, settings, delivery: 'none' });
  await deliverPdfAsImage(doc, `${documentFileName}.png`);
}
