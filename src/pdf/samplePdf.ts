import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generates a real 3-page Physics & Calculus Practice PDF in memory using pdf-lib
 * so users immediately experience authentic GoodNotes-style PDF annotation on launch
 * (and can also import any of their own PDF files).
 */
export async function createSampleExamPdf(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const courier = await pdfDoc.embedFont(StandardFonts.Courier);

  const ink = rgb(0.09, 0.1, 0.12);
  const muted = rgb(0.38, 0.41, 0.46);
  const rule = rgb(0.84, 0.86, 0.9);
  const accent = rgb(0.11, 0.31, 0.85);
  const boxFill = rgb(0.965, 0.972, 0.985);

  // --- PAGE 1: Kinematics & Motion ---
  const p1 = pdfDoc.addPage([612, 792]);
  p1.drawText('PHYSICS & CALCULUS PRACTICE SHEET', {
    x: 48,
    y: 742,
    size: 10,
    font: helveticaBold,
    color: accent,
  });
  p1.drawText('01. Kinematics & Projectile Motion', {
    x: 48,
    y: 716,
    size: 20,
    font: helveticaBold,
    color: ink,
  });
  p1.drawText('Annotate directly in the margins, highlight key formulas, or insert a scratchpad page.', {
    x: 48,
    y: 694,
    size: 10.5,
    font: helvetica,
    color: muted,
  });
  p1.drawLine({ start: { x: 48, y: 682 }, end: { x: 564, y: 682 }, thickness: 1, color: rule });

  // Formula reference box
  p1.drawRectangle({
    x: 48,
    y: 598,
    width: 516,
    height: 68,
    color: boxFill,
    borderColor: rule,
    borderWidth: 1,
  });
  p1.drawText('Core Equations of Uniformly Accelerated Motion', {
    x: 62,
    y: 646,
    size: 10,
    font: helveticaBold,
    color: muted,
  });
  p1.drawText('v = u + at          s = ut + 1/2 at^2          v^2 = u^2 + 2as', {
    x: 62,
    y: 618,
    size: 12,
    font: courier,
    color: ink,
  });

  // Problem 1
  p1.drawText('Problem 1.1  (Constant Acceleration)', {
    x: 48,
    y: 566,
    size: 12.5,
    font: helveticaBold,
    color: ink,
  });
  p1.drawText(
    'A particle starts from rest at x = 0 and accelerates uniformly at 4.0 m/s^2 for 6.0 s,',
    { x: 48, y: 546, size: 11, font: helvetica, color: ink }
  );
  p1.drawText(
    'then moves at constant velocity for 4.0 s. Find (a) the peak velocity and (b) total distance.',
    { x: 48, y: 530, size: 11, font: helvetica, color: ink }
  );
  p1.drawText('Workspace:', { x: 48, y: 504, size: 9.5, font: helveticaBold, color: muted });
  p1.drawRectangle({
    x: 48,
    y: 344,
    width: 516,
    height: 152,
    borderColor: rule,
    borderWidth: 0.75,
  });

  // Problem 1.2
  p1.drawText('Problem 1.2  (Projectile Range & Peak Height)', {
    x: 48,
    y: 312,
    size: 12.5,
    font: helveticaBold,
    color: ink,
  });
  p1.drawText(
    'A ball is launched at v0 = 30 m/s at an angle of 37 deg above horizontal (g = 9.8 m/s^2).',
    { x: 48, y: 292, size: 11, font: helvetica, color: ink }
  );
  p1.drawText(
    'Sketch the velocity components vx, vy below and calculate time of flight T and range R.',
    { x: 48, y: 276, size: 11, font: helvetica, color: ink }
  );
  // Minimal axes diagram for student to annotate
  p1.drawLine({ start: { x: 74, y: 112 }, end: { x: 240, y: 112 }, thickness: 1, color: muted });
  p1.drawLine({ start: { x: 74, y: 112 }, end: { x: 74, y: 230 }, thickness: 1, color: muted });
  p1.drawText('y (m)', { x: 56, y: 236, size: 9, font: helvetica, color: muted });
  p1.drawText('x (m)', { x: 246, y: 109, size: 9, font: helvetica, color: muted });
  p1.drawText('Page 1 of 3', { x: 512, y: 32, size: 9, font: helvetica, color: muted });

  // --- PAGE 2: Newton's Laws & Free-Body Diagrams ---
  const p2 = pdfDoc.addPage([612, 792]);
  p2.drawText('PHYSICS & CALCULUS PRACTICE SHEET', {
    x: 48,
    y: 742,
    size: 10,
    font: helveticaBold,
    color: accent,
  });
  p2.drawText("02. Newton's Laws & Inclined Planes", {
    x: 48,
    y: 716,
    size: 20,
    font: helveticaBold,
    color: ink,
  });
  p2.drawLine({ start: { x: 48, y: 700 }, end: { x: 564, y: 700 }, thickness: 1, color: rule });

  p2.drawText('Problem 2.1  (Block on a Rough Incline)', {
    x: 48,
    y: 668,
    size: 12.5,
    font: helveticaBold,
    color: ink,
  });
  p2.drawText(
    'A block of mass m = 5.0 kg rests on a 30 deg inclined plane with kinetic friction mu_k = 0.20.',
    { x: 48, y: 648, size: 11, font: helvetica, color: ink }
  );
  p2.drawText(
    'Draw the Free-Body Diagram (N, mg, f_k) on the incline below and solve for acceleration a.',
    { x: 48, y: 632, size: 11, font: helvetica, color: ink }
  );

  // Inclined plane triangle diagram
  p2.drawLine({ start: { x: 80, y: 470 }, end: { x: 310, y: 470 }, thickness: 1.4, color: ink });
  p2.drawLine({ start: { x: 310, y: 470 }, end: { x: 310, y: 585 }, thickness: 1.4, color: ink });
  p2.drawLine({ start: { x: 80, y: 470 }, end: { x: 310, y: 585 }, thickness: 1.4, color: ink });
  p2.drawText('30 deg', { x: 118, y: 478, size: 9.5, font: helvetica, color: muted });
  p2.drawText('Draw forces with Arrow / Pen tool', {
    x: 342,
    y: 540,
    size: 9.5,
    font: helvetica,
    color: muted,
  });

  p2.drawText('Problem 2.2  (Two-Block Tension System)', {
    x: 48,
    y: 416,
    size: 12.5,
    font: helveticaBold,
    color: ink,
  });
  p2.drawText(
    'Two masses m1 = 3 kg and m2 = 7 kg are connected by a light inextensible string over a',
    { x: 48, y: 396, size: 11, font: helvetica, color: ink }
  );
  p2.drawText(
    'frictionless pulley. Derive expressions for system acceleration a and string tension T.',
    { x: 48, y: 380, size: 11, font: helvetica, color: ink }
  );
  p2.drawText('F_net = m * a', { x: 48, y: 350, size: 11, font: courier, color: accent });
  p2.drawText('Page 2 of 3', { x: 512, y: 32, size: 9, font: helvetica, color: muted });

  // --- PAGE 3: Work, Energy & Integration ---
  const p3 = pdfDoc.addPage([612, 792]);
  p3.drawText('PHYSICS & CALCULUS PRACTICE SHEET', {
    x: 48,
    y: 742,
    size: 10,
    font: helveticaBold,
    color: accent,
  });
  p3.drawText('03. Work-Energy Theorem & Calculus', {
    x: 48,
    y: 716,
    size: 20,
    font: helveticaBold,
    color: ink,
  });
  p3.drawLine({ start: { x: 48, y: 700 }, end: { x: 564, y: 700 }, thickness: 1, color: rule });

  p3.drawRectangle({
    x: 48,
    y: 626,
    width: 516,
    height: 54,
    color: boxFill,
    borderColor: rule,
    borderWidth: 1,
  });
  p3.drawText('K = 1/2 m v^2          W = Integral(F(x) dx)          Delta K = W_net', {
    x: 64,
    y: 648,
    size: 11.5,
    font: courier,
    color: ink,
  });

  p3.drawText('Problem 3.1  (Variable Force Integration)', {
    x: 48,
    y: 592,
    size: 12.5,
    font: helveticaBold,
    color: ink,
  });
  p3.drawText(
    'A variable force F(x) = (6x^2 - 4x + 2) N acts along the x-axis on a 2.0 kg object moving',
    { x: 48, y: 572, size: 11, font: helvetica, color: ink }
  );
  p3.drawText(
    'from x = 0 m to x = 3 m. Compute total work done and final speed if initial speed is 2 m/s.',
    { x: 48, y: 556, size: 11, font: helvetica, color: ink }
  );
  p3.drawText('Page 3 of 3', { x: 512, y: 32, size: 9, font: helvetica, color: muted });

  return pdfDoc.save();
}
