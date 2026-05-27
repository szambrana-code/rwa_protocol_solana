/** Plantillas §8 — cuerpos texto + HTML (MERSO RWA Solana). */

export type EmailTemplate = {
  subject: string;
  text: string;
  html: string;
};

export function welcomeUserTemplate(displayName: string): EmailTemplate {
  const name = escapeHtml(displayName);
  return {
    subject: "Bienvenido a MERSO",
    text: `Hola ${displayName},

Te damos la bienvenida a MERSO. Tu cuenta quedó registrada correctamente.

Si no esperabas este mensaje, ignóralo.

— Equipo MERSO`,
    html: `<p>Hola <b>${name}</b>,</p>
<p>Te damos la bienvenida a <b>MERSO</b>. Tu cuenta quedó registrada correctamente.</p>
<p>Si no esperabas este mensaje, ignóralo.</p>
<p>— Equipo MERSO</p>`,
  };
}

/** Aprobación SPL / preparación de compra (firma en wallet). */
export function splPreparePurchaseTemplate(params: {
  companyName: string;
  context: string;
  nextStepHint: string;
}): EmailTemplate {
  const c = escapeHtml(params.companyName);
  return {
    subject: `MERSO — Preparar compra (${params.companyName})`,
    text: `Hola,

Hay una acción pendiente en Solana para continuar con tu compra en ${params.companyName}.

${params.context}

${params.nextStepHint}

— Equipo MERSO`,
    html: `<p>Hola,</p>
<p>Hay una acción pendiente en <b>Solana</b> para continuar con tu compra en <b>${c}</b>.</p>
<p>${escapeHtml(params.context)}</p>
<p>${escapeHtml(params.nextStepHint)}</p>
<p>— Equipo MERSO</p>`,
  };
}

/** Compra BNPL: tx lista para firmar (loan PDA ya conocido). */
export function bnplPrepareSignTemplate(params: {
  companyName: string;
  loanPda: string;
  loanId: string;
  itemId: string;
  installmentsNote: string;
}): EmailTemplate {
  const c = escapeHtml(params.companyName);
  return {
    subject: `MERSO — Compra BNPL lista para firmar (${params.companyName})`,
    text: `Hola,

Tu compra a plazos (BNPL) con ${params.companyName} está preparada.

- ID préstamo (interno): ${params.loanId}
- Cuenta préstamo (PDA): ${params.loanPda}
- Ítem: ${params.itemId}
- Cuotas: ${params.installmentsNote}

Firma la transacción que te devolvió la API con la wallet del comprador y envía la confirmación según la documentación.

— Equipo MERSO`,
    html: `<p>Hola,</p>
<p>Tu compra a plazos (<b>BNPL</b>) con <b>${c}</b> está preparada.</p>
<ul>
<li>ID préstamo (interno): <code>${escapeHtml(params.loanId)}</code></li>
<li>Cuenta préstamo (PDA): <code>${escapeHtml(params.loanPda)}</code></li>
<li>Ítem: <b>${escapeHtml(params.itemId)}</b></li>
<li>Cuotas: ${escapeHtml(params.installmentsNote)}</li>
</ul>
<p>Firma la transacción que te devolvió la API con la wallet del comprador y envía la confirmación según la documentación.</p>
<p>— Equipo MERSO</p>`,
  };
}

/** BNPL confirmada on-chain. */
export function bnplPurchaseOpenedTemplate(params: {
  companyName: string;
  loanPda: string;
  loanId: string;
  itemId: string;
  signatureShort: string;
  installmentsNote: string;
}): EmailTemplate {
  const c = escapeHtml(params.companyName);
  return {
    subject: `MERSO — Compra BNPL activa (${params.companyName})`,
    text: `Hola,

Tu compra BNPL con ${params.companyName} quedó confirmada en la cadena.

- ID préstamo: ${params.loanId}
- PDA: ${params.loanPda}
- Ítem: ${params.itemId}
- Firma (recorte): ${params.signatureShort}
- Cuotas: ${params.installmentsNote}

— Equipo MERSO`,
    html: `<p>Hola,</p>
<p>Tu compra <b>BNPL</b> con <b>${c}</b> quedó confirmada en la cadena.</p>
<ul>
<li>ID préstamo: <code>${escapeHtml(params.loanId)}</code></li>
<li>PDA: <code>${escapeHtml(params.loanPda)}</code></li>
<li>Ítem: <b>${escapeHtml(params.itemId)}</b></li>
<li>Firma: <code>${escapeHtml(params.signatureShort)}</code></li>
<li>Cuotas: ${escapeHtml(params.installmentsNote)}</li>
</ul>
<p>— Equipo MERSO</p>`,
  };
}

export function installmentPaymentReceivedTemplate(params: {
  companyName: string;
  itemId: string;
  paymentLabel: string;
  remainingNote: string;
}): EmailTemplate {
  const c = escapeHtml(params.companyName);
  return {
    subject: `MERSO — Pago de cuota recibido (${params.companyName})`,
    text: `Hola,

Recibimos un pago de cuota para ${params.companyName}, ítem ${params.itemId}.

- Detalle: ${params.paymentLabel}
- Estado: ${params.remainingNote}

— Equipo MERSO`,
    html: `<p>Hola,</p>
<p>Recibimos un <b>pago de cuota</b> para <b>${c}</b>, ítem <b>${escapeHtml(
      params.itemId
    )}</b>.</p>
<ul>
<li>Detalle: ${escapeHtml(params.paymentLabel)}</li>
<li>Estado: ${escapeHtml(params.remainingNote)}</li>
</ul>
<p>— Equipo MERSO</p>`,
  };
}

export function upfrontPurchaseCompletedTemplate(params: {
  companyName: string;
  itemSaleId: string;
  itemId: string;
  signatureShort: string;
}): EmailTemplate {
  const c = escapeHtml(params.companyName);
  return {
    subject: `MERSO — Compra al contado completada (${params.companyName})`,
    text: `Hola,

Tu compra upfront con ${params.companyName} se completó correctamente.

- Venta: ${params.itemSaleId}
- Ítem: ${params.itemId}
- Firma (recorte): ${params.signatureShort}

— Equipo MERSO`,
    html: `<p>Hola,</p>
<p>Tu compra <b>upfront</b> con <b>${c}</b> se completó correctamente.</p>
<ul>
<li>Venta: <code>${escapeHtml(params.itemSaleId)}</code></li>
<li>Ítem: <b>${escapeHtml(params.itemId)}</b></li>
<li>Firma: <code>${escapeHtml(params.signatureShort)}</code></li>
</ul>
<p>— Equipo MERSO</p>`,
  };
}

export function upfrontPrepareSignTemplate(params: {
  companyName: string;
  itemSaleId: string;
  itemId: string;
}): EmailTemplate {
  return splPreparePurchaseTemplate({
    companyName: params.companyName,
    context: `Compra al contado (upfront) — venta ${params.itemSaleId}, ítem ${params.itemId}.`,
    nextStepHint:
      "Firma la transacción devuelta por la API con la wallet del comprador y llama a POST /merso-upfront-confirm con itemSaleId y signature.",
  });
}

/** Alerta operativa para administradores (errores internos, incidencias). */
export function operationalAlertTemplate(params: {
  title: string;
  detail: string;
}): EmailTemplate {
  return {
    subject: `[MERSO API] ${params.title}`,
    text: `${params.title}\n\n${params.detail}`,
    html: `<h2>${escapeHtml(
      params.title
    )}</h2><pre style="white-space:pre-wrap;font-family:monospace">${escapeHtml(
      params.detail
    )}</pre>`,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
