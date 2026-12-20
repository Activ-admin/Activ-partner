import * as fs from "fs";
import * as path from "path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

type Statement = {
  status: string;
  payoutDate: Date | null;
  isGstRegistered: boolean | null;
  grossBookingAmount: number;
  commissionPercent: number | null;
  activCommission: number | null;
  gstOnCommission: number | null;
  netReceived: number | null;
  amountReceived: number | null;
  transactionId: string;
  bank: {
    accountHolderName?: string;
    bankName: string;
    accountNumber: string;
    ifscCode?: string;
    verified?: boolean;
  } | null;
} & (
  | { payoutId: string; settlement: [string, string][] }
  | {
      bookingId: string;
      activityName: string;
      slotDate: string;
      slotTime: string;
      slotBasePrice: number;
    }
);

export async function renderStatement(statement: Statement) {
  const templateFile = statement.isGstRegistered
    ? "transaction-statement-gst.pdf"
    : "transaction-statement-non-gst.pdf";
  const templatePath = path.join(
    __dirname,
    "..",
    "legal",
    "templates",
    templateFile,
  );
  const templateBytes = fs.readFileSync(templatePath);
  const templateDoc = await PDFDocument.load(templateBytes);

  const outDoc = await PDFDocument.create();
  const [page] = await outDoc.copyPages(templateDoc, [0]);
  outDoc.addPage(page);
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const money = (v: number | null | undefined) =>
    v == null ? "Unavailable" : `Rs. ${v.toFixed(2)}`;
  const statusLabel =
    statement.status.charAt(0).toUpperCase() + statement.status.slice(1);
  const payoutDateLabel = statement.payoutDate
    ? new Date(statement.payoutDate)
        .toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })
        .replace(/\b(am|pm)\b/g, (value) => value.toUpperCase()) + " IST"
    : "-";

  const draw = (
    text: string,
    x: number,
    boxY: number,
    boxW: number,
    boxH: number,
    textY: number,
    bold = false,
    size = 11,
    background = rgb(1, 1, 1),
    alignRight = false,
  ) => {
    page.drawRectangle({
      x,
      y: boxY,
      width: boxW,
      height: boxH,
      color: background,
    });
    const textFont = bold ? boldFont : font;
    const textSize = Math.min(
      size,
      (size * (boxW - 12)) /
        Math.max(1, textFont.widthOfTextAtSize(text, size)),
    );
    const textWidth = textFont.widthOfTextAtSize(text, textSize);
    page.drawText(text, {
      x: alignRight ? x + boxW - textWidth - 10 : x + (boxW - textWidth) / 2,
      y: textY,
      size: textSize,
      font: textFont,
      color: rgb(0.12, 0.12, 0.12),
    });
  };

  const greenColor = rgb(0, 0.749, 0.3882);
  const darkColor = rgb(0.0078, 0.098, 0.1451);
  const grayColor = rgb(0.35, 0.35, 0.35);
  const lineGray = rgb(0.78, 0.78, 0.78);

  const statusColor =
    statement.status.toLowerCase() === "failed"
      ? rgb(0.92, 0.23, 0.23)
      : statement.status.toLowerCase() === "pending"
        ? rgb(0.88, 0.58, 0.0)
        : greenColor;

  const rate = statement.commissionPercent;
  const label =
    rate == null ? "ACTIV Commission" : `ACTIV Commission (${rate}%)`;
  page.drawRectangle({
    x: 310,
    y: 519,
    width: 130,
    height: 18,
    color: rgb(1, 1, 1),
  });
  page.drawText(label, { x: 317, y: 525.38, size: 10, font, color: darkColor });
  if (statement.isGstRegistered == null) {
    draw("Venue GST status unavailable", 120, 606, 355, 27, 620, true);
    draw(
      "Venue GST status unavailable for this payout.",
      32,
      63,
      530,
      26,
      73,
      false,
      9,
    );
  }

  // Payout Breakdown (right column)
  const signX = 448;
  const amountX = 473;

  // Gross booking amount (+ Rs. xxx)
  page.drawRectangle({
    x: 440,
    y: 546.36,
    width: 115,
    height: 18,
    color: rgb(1, 1, 1),
  });
  page.drawText("+", {
    x: signX,
    y: 552.36,
    size: 11,
    font,
    color: darkColor,
  });
  page.drawText(money(statement.grossBookingAmount), {
    x: amountX,
    y: 552.36,
    size: 11,
    font,
    color: darkColor,
  });

  // ACTIV commission (- Rs. xxx)
  page.drawRectangle({
    x: 440,
    y: 519.38,
    width: 115,
    height: 18,
    color: rgb(1, 1, 1),
  });
  page.drawText("-", {
    x: signX + 1,
    y: 525.38,
    size: 11,
    font: boldFont,
    color: darkColor,
  });
  page.drawText(money(statement.activCommission), {
    x: amountX,
    y: 525.38,
    size: 11,
    font,
    color: darkColor,
  });

  // GST on commission (- Rs. xxx) - box stays above divider line y=493.28
  page.drawRectangle({
    x: 446,
    y: 494.5,
    width: 109,
    height: 18,
    color: rgb(1, 1, 1),
  });
  page.drawText("-", {
    x: signX + 1,
    y: 498.29,
    size: 11,
    font: boldFont,
    color: darkColor,
  });
  page.drawText(
    statement.gstOnCommission == null ? "" : money(statement.gstOnCommission),
    {
      x: amountX,
      y: 498.29,
      size: 11,
      font,
      color: darkColor,
    },
  );

  // Full-width divider line above Net Received
  page.drawLine({
    start: { x: 317.66, y: 493.28 },
    end: { x: 550.59, y: 493.28 },
    thickness: 0.75,
    color: lineGray,
  });

  // Net Received amount (bold green)
  page.drawRectangle({
    x: 440,
    y: 462.5,
    width: 115,
    height: 20,
    color: rgb(1, 1, 1),
  });
  page.drawText(money(statement.netReceived), {
    x: amountX - 5,
    y: 469.01,
    size: 13,
    font: boldFont,
    color: greenColor,
  });

  // Transaction Details summary (left column)
  const leftX = 47.5;

  // Status: Success | Non-GST Registered Venue (single line, Success in green)
  page.drawRectangle({
    x: 40,
    y: 546.36,
    width: 245,
    height: 18,
    color: rgb(1, 1, 1),
  });
  const statusPrefix = "Status: ";
  const venueTypeSuffix =
    statement.isGstRegistered == null
      ? ""
      : statement.isGstRegistered
        ? " | GST Registered Venue"
        : " | Non-GST Registered Venue";
  const statusY = 552.36;
  const statusFontSize = 10;

  page.drawText(statusPrefix, {
    x: leftX,
    y: statusY,
    size: statusFontSize,
    font: boldFont,
    color: darkColor,
  });
  const statusPrefixW = boldFont.widthOfTextAtSize(
    statusPrefix,
    statusFontSize,
  );

  page.drawText(statusLabel, {
    x: leftX + statusPrefixW,
    y: statusY,
    size: statusFontSize,
    font: boldFont,
    color: statusColor,
  });
  const statusLabelW = boldFont.widthOfTextAtSize(statusLabel, statusFontSize);

  page.drawText(venueTypeSuffix, {
    x: leftX + statusPrefixW + statusLabelW,
    y: statusY,
    size: statusFontSize,
    font,
    color: grayColor,
  });

  // Amount Received (aligned at leftX, bold green)
  page.drawRectangle({
    x: 40,
    y: 503.49,
    width: 245,
    height: 22,
    color: rgb(1, 1, 1),
  });
  page.drawText(money(statement.amountReceived), {
    x: leftX,
    y: 509.49,
    size: 14,
    font: boldFont,
    color: greenColor,
  });

  // Payout Date (aligned at leftX, reduced font size)
  page.drawRectangle({
    x: 40,
    y: 465.21,
    width: 245,
    height: 18,
    color: rgb(1, 1, 1),
  });
  page.drawText(payoutDateLabel, {
    x: leftX,
    y: 471.21,
    size: 9.5,
    font,
    color: darkColor,
  });

  // Measured from both templates: inset fills preserve the grid and row shading.
  const rowBackground = (index: number) =>
    index % 2 ? rgb(246 / 255, 244 / 255, 244 / 255) : rgb(1, 1, 1);
  if ("settlement" in statement) {
    draw("Transaction & Settlement Details", 25, 429, 205, 21, 436, true, 11);
    statement.settlement.forEach(([label, value], index) => {
      const y = 402.66 - index * 24.009;
      draw(label, 28, y, 91, 22, y + 6.5, true, 10, rowBackground(index));
      draw(
        value,
        123,
        y,
        442,
        22,
        y + 6.5,
        false,
        10,
        rowBackground(index),
        true,
      );
    });
  } else
    [
      statement.activityName,
      statement.slotDate,
      statement.slotTime,
      money(statement.slotBasePrice),
      statement.bookingId,
      statement.transactionId,
    ].forEach((value, index) =>
      draw(
        value,
        123,
        402.66 - index * 24.009,
        442,
        22,
        409.16 - index * 24.009,
        false,
        10,
        rowBackground(index),
        true,
      ),
    );

  [
    statement.bank?.accountHolderName ?? "-",
    statement.bank?.bankName ?? "-",
    statement.bank?.accountNumber ?? "-",
    statement.bank?.ifscCode ?? "-",
    statement.bank?.verified == null
      ? "-"
      : statement.bank.verified
        ? "Verified"
        : "Unverified",
  ].forEach((value, index) =>
    draw(
      value,
      124,
      221.7 - index * 24.009,
      444,
      22,
      228.2 - index * 24.009,
      false,
      10,
      rowBackground(index),
      true,
    ),
  );

  const pdfBytes = await outDoc.save();
  return {
    base64: Buffer.from(pdfBytes).toString("base64"),
    filename: `ACTIV_Transaction_${(statement.transactionId || ("payoutId" in statement ? statement.payoutId : statement.bookingId)).replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
    mimeType: "application/pdf",
  };
}
