import { readFileSync } from "fs";
import { join } from "path";

function apiVersion(): string {
  try {
    const pkgPath = join(__dirname, "../../package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}

/**
 * Especificación OpenAPI 3.0 — documentación completa de la API REST (Fase 7).
 */
export function getOpenApiSpec(): Record<string, unknown> {
  const publicUrl = process.env.API_PUBLIC_URL?.trim();
  const servers = publicUrl
    ? [{ url: publicUrl, description: "Entorno configurado (API_PUBLIC_URL)" }]
    : [{ url: "/", description: "Host actual (mismo origen)" }];

  return {
    openapi: "3.0.3",
    info: {
      title: "Merso RWA API (Solana)",
      version: apiVersion(),
      description: [
        "API REST para compras **BNPL** y **upfront** sobre Solana.",
        "",
        "**Autenticación compañía:** `POST /auth` con `company_id` y `api_key` devuelve un JWT (`type: company`).",
        "Incluir en rutas protegidas: `Authorization: Bearer <token>`.",
        "",
        "**JWT admin:** `type: admin` firmado con `JWT_MERSO_SECRET` (paridad con el stack Ethereum).",
        "Sirve para `GET /get-master-status`, consultas de préstamos globales y `company_id` en query donde aplique.",
        "",
        "**Préstamos (lectura):** `GET /user-loans`, `GET /loan/{id}`, `GET /loan/{loanId}/transactions` (JWT compañía o admin).",
        "",
        "**Upfront:** mismo flujo que BNPL usando `POST /merso-buy-item` con `paymentMode: UPFRONT` o el `default_payment_mode` de la compañía.",
        "",
        "**Prefund WSOL:** `POST /merso-prepare-wsol-wrap` devuelve una transacción para que el comprador firme (SOL nativo → ATA WSOL); la API no mueve fondos sin firma. Sirve antes de `POST /merso-buy-item` en **UPFRONT** o **PNPL** cuando el mint es WSOL y el servidor está en modo prefund (`UPFRONT_INLINE_WSOL_WRAP` / `BNPL_INLINE_WSOL_WRAP` en false).",
        "",
        "**WSOL phased (solo mint WSOL):** `POST /merso-prepare-wsol-purchase` con `phase=wrap` (hasta `itemPrice` o mitad en PNPL con `BNPL_WSOL_TWO_STEP_UX` / `bnplWsolTwoStepUx`), opcional `phase=wrap_topup` hasta `itemPrice` completo, y `phase=buy` sin wrap nativo en esa firma. **UPFRONT** o **PNPL**. Otros SPL: `POST /merso-buy-item`.",
        "",
        "**Préstamos BNPL (campos extra):** si aplicas la migración `002_loan_onchain_snapshot`, las filas `loans` incluyen espejo on-chain de cuotas (`installments_remaining`, `unpayment_number`, `loan_completed_on_chain`), rellenado por listeners Anchor (`merso_bnpl_rwa`) y/o el worker `PaymentMonitor`. No forman parte del contrato HTTP hasta que la BD esté migrada.",
      ].join("\n"),
      contact: {
        name: "Merso RWA",
      },
    },
    servers,
    tags: [
      { name: "Health", description: "Comprobaciones de vida" },
      { name: "Auth", description: "Token JWT de compañía" },
      { name: "BNPL", description: "Compra a plazos y upfront" },
      {
        name: "Loans",
        description: "Consulta de préstamos y transacciones (paridad API BNPL)",
      },
      { name: "Admin", description: "Lectura on-chain / estado master" },
      { name: "Webhooks", description: "Integración Helius (entrada on-chain)" },
      {
        name: "Webhooks comercio (Web2)",
        description:
          "Notificaciones HTTP salientes a la URL del comercio (modelo tipo Stripe). Activar con MERCHANT_WEBHOOK_W2_ENABLED=true; ver docs/webhook-comercio-reserva-item.md",
      },
    ],
    paths: {
      "/health": {
        get: {
          tags: ["Health"],
          summary: "Estado del servicio",
          operationId: "getHealth",
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/HealthResponse" },
                },
              },
            },
          },
        },
      },
      "/ping": {
        get: {
          tags: ["Health"],
          summary: "Ping simple",
          operationId: "getPing",
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/PingResponse" },
                },
              },
            },
          },
        },
      },
      "/auth": {
        post: {
          tags: ["Auth"],
          summary: "Obtener JWT de compañía",
          description:
            "Valida `api_key` (bcrypt) y emite JWT firmado con el `jwt_secret` de la compañía. Duración típica 12 h.",
          operationId: "postAuth",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AuthRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Token emitido",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/AuthSuccess" },
                },
              },
            },
            "400": { description: "Faltan campos", content: errorContent() },
            "401": { description: "Credenciales inválidas", content: errorContent() },
            "404": { description: "Compañía no encontrada", content: errorContent() },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/merso-buy-item": {
        post: {
          tags: ["BNPL", "Webhooks comercio (Web2)"],
          summary: "Construir transacción de compra (BNPL o upfront)",
          description:
            "Requiere JWT `type: company`. Crea registro en BD y devuelve `transactionBase64` para firmar con la wallet del comprador (`userAddress`).",
          operationId: "postMersoBuyItem",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MersoBuyItemRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Transacción lista (modo PNPL o UPFRONT)",
              content: {
                "application/json": {
                  schema: {
                    oneOf: [
                      { $ref: "#/components/schemas/MersoBuyItemPnplResponse" },
                      { $ref: "#/components/schemas/MersoBuyItemUpfrontResponse" },
                    ],
                  },
                },
              },
            },
            "400": { description: "Parámetros inválidos", content: errorContent() },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": {
              description: "Compañía o despliegue no encontrado",
              content: errorContent(),
            },
            "422": {
              description:
                "Sin despliegue en BD, ALT incompleta, UPFRONT+WSOL sin saldo wrapped previo (`UPFRONT_WSOL_PREFUND_REQUIRED` / `UPFRONT_INLINE_WSOL_WRAP`), BNPL+WSOL prefund (`BNPL_WSOL_PREFUND_REQUIRED` / `BNPL_INLINE_WSOL_WRAP`), ítem reservado por otro checkout (`ITEM_ID_RESERVED` con MERCHANT_WEBHOOK_W2_ENABLED=true), u otros 422 de compra",
              content: errorContent(),
            },
            "500": {
              description: "Error al construir la compra",
              content: errorContent(),
            },
          },
        },
      },
      "/merso-prepare-wsol-wrap": {
        post: {
          tags: ["BNPL"],
          summary: "Preparar transacción SOL nativo → WSOL (ATA del comprador)",
          description:
            "Requiere JWT de compañía. Misma utilidad para **UPFRONT** o **BNPL (PNPL)** con pago en WSOL cuando la compra va en modo prefund (sin wrap en `/merso-buy-item`). Devuelve `transactionBase64` para que `userAddress` firme (transfer a ATA + syncNative). Fee payer: relayer (`BNPL_RELAYER_*`). Sin firma del usuario no hay movimiento de fondos.",
          operationId: "postMersoPrepareWsolWrap",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MersoPrepareWsolWrapRequest" },
              },
            },
          },
          responses: {
            "200": {
              description:
                "`wrapNeeded: false` si el ATA ya cumple `needAtLeastWsolLamports`; si no, incluye transacción.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/MersoPrepareWsolWrapResponse" },
                },
              },
            },
            "400": { description: "Parámetros inválidos", content: errorContent() },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": { description: "Compañía no encontrada", content: errorContent() },
            "422": {
              description:
                "Mint no WSOL, saldo nativo insuficiente o déficit no cubrible",
              content: errorContent(),
            },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/merso-prepare-wsol-purchase": {
        post: {
          tags: ["BNPL"],
          summary: "WSOL: fase wrap o fase compra (UPFRONT o PNPL)",
          description:
            "Solo si el mint de pago es **WSOL** (So111… o 9pan…). Mismo cuerpo base que `POST /merso-buy-item` más `phase`: `wrap` (SOL nativo→ATA), `wrap_topup` (PNPL modo dos pasos: completar hasta `itemPrice`), `buy` (compra **sin** wrap nativo en esa tx). Para otros SPL usar `/merso-buy-item`.",
          operationId: "postMersoPrepareWsolPurchase",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/MersoPrepareWsolPurchaseRequest",
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Fase wrap o transacción de compra (buy)",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    description:
                      "Incluye `wsolPhasedPurchase: true`, `phase`, `paymentMode` y campos de wrap o de compra según la fase.",
                  },
                },
              },
            },
            "400": {
              description: "Parámetros inválidos (p. ej. phase)",
              content: errorContent(),
            },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": { description: "Compañía no encontrada", content: errorContent() },
            "422": {
              description:
                "Mint no WSOL (`MERSO_WSOL_PHASED_MINT_NOT_WSOL`), prefund WSOL insuficiente en fase buy, u otros 422 de compra",
              content: errorContent(),
            },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/merso-bnpl-confirm": {
        post: {
          tags: ["BNPL", "Webhooks comercio (Web2)"],
          summary: "Confirmar compra BNPL on-chain",
          description:
            "Verifica la transacción en Solana y marca el préstamo como confirmado. Con `MERCHANT_WEBHOOK_W2_ENABLED=true`, antes valida reserva activa ligada a `loan_id` (`ITEM_ID_RESERVATION_INVALID` si falla).",
          operationId: "postMersoBnplConfirm",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MersoBnplConfirmRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Confirmación aplicada",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SuccessFlag" },
                },
              },
            },
            "400": {
              description: "Firma o préstamo inválido",
              content: errorContent(),
            },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": { description: "Préstamo no encontrado", content: errorContent() },
            "422": {
              description:
                "Sin reserva Web2 activa para este préstamo o datos incoherentes (`ITEM_ID_RESERVATION_INVALID` con MERCHANT_WEBHOOK_W2_ENABLED=true); debe existir checkout previo vía POST /merso-buy-item",
              content: errorContent(),
            },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/merso-upfront-confirm": {
        post: {
          tags: ["BNPL", "Webhooks comercio (Web2)"],
          summary: "Confirmar compra upfront on-chain",
          description:
            "Verifica la transacción en Solana y marca la venta. Con `MERCHANT_WEBHOOK_W2_ENABLED=true`, antes valida reserva activa ligada a `item_sale_id` (`ITEM_ID_RESERVATION_INVALID` si falla).",
          operationId: "postMersoUpfrontConfirm",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MersoUpfrontConfirmRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Confirmación aplicada",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SuccessFlag" },
                },
              },
            },
            "400": {
              description: "Transacción inválida o digest no coincide",
              content: errorContent(),
            },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": {
              description: "Venta o registro upfront no encontrado",
              content: errorContent(),
            },
            "422": {
              description:
                "Sin reserva Web2 activa para esta venta o datos incoherentes (`ITEM_ID_RESERVATION_INVALID` con MERCHANT_WEBHOOK_W2_ENABLED=true); debe existir checkout previo vía POST /merso-buy-item",
              content: errorContent(),
            },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/user-loans": {
        get: {
          tags: ["Loans"],
          summary: "Listar préstamos de un comprador por wallet",
          description:
            "Filtra por `company_id` del JWT de compañía. Con JWT **admin**, enviar `company_id` en query para la misma compañía.",
          operationId: "getUserLoans",
          security: [{ BearerAuth: [] }],
          parameters: [
            {
              name: "userAddress",
              in: "query",
              required: true,
              schema: { type: "string" },
              description: "Wallet del comprador (Base58), misma que en merso-buy-item",
            },
            {
              name: "company_id",
              in: "query",
              required: false,
              schema: { type: "string", format: "uuid" },
              description: "Obligatorio con JWT admin",
            },
            { name: "page", in: "query", schema: { type: "integer", default: 1 } },
            {
              name: "limit",
              in: "query",
              schema: { type: "integer", default: 20, maximum: 100 },
            },
          ],
          responses: {
            "200": {
              description: "Lista paginada",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/UserLoansResponse" },
                },
              },
            },
            "400": { description: "Parámetros inválidos", content: errorContent() },
            "403": {
              description: "Token no válido para esta operación",
              content: errorContent(),
            },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/loan/{loanId}/transactions": {
        get: {
          tags: ["Loans"],
          summary: "Transacciones on-chain registradas para un préstamo",
          operationId: "getLoanTransactions",
          security: [{ BearerAuth: [] }],
          parameters: [
            {
              name: "loanId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          responses: {
            "200": {
              description: "Lista de hashes (loan_transactions)",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/LoanTransactionsResponse" },
                },
              },
            },
            "403": {
              description: "Préstamo de otra compañía",
              content: errorContent(),
            },
            "404": { description: "Préstamo no encontrado", content: errorContent() },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/loan/{id}": {
        get: {
          tags: ["Loans"],
          summary: "Detalle de un préstamo por UUID",
          description: "Compañía solo ve préstamos propios; admin ve cualquiera.",
          operationId: "getLoanById",
          security: [{ BearerAuth: [] }],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          responses: {
            "200": {
              description: "Fila `loans`",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/LoanDetailResponse" },
                },
              },
            },
            "403": { description: "Sin permiso", content: errorContent() },
            "404": { description: "No encontrado", content: errorContent() },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/get-master-status": {
        get: {
          tags: ["Admin"],
          summary: "Estado del programa master RWA (lectura RPC)",
          description:
            "Acepta JWT `type: admin` o `type: company`. Usa `ANCHOR_PROVIDER_URL` / RPC configurado.",
          operationId: "getMasterStatus",
          security: [{ BearerAuth: [] }],
          responses: {
            "200": {
              description: "Estado on-chain",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/MasterStatusResponse" },
                },
              },
            },
            "401": {
              description: "Sin token o token inválido",
              content: errorContent(),
            },
            "500": {
              description: "Error de lectura Solana o misconfiguración",
              content: errorContent(),
            },
          },
        },
      },
      "/helius-webhook": {
        post: {
          tags: ["Webhooks"],
          summary: "Webhook Helius (reconciliación de firmas)",
          description:
            "Cabecera `Authorization: Bearer <HELIUS_WEBHOOK_SECRET>` o `x-webhook-secret: <secreto>`. Cuerpo: payload JSON de Helius.",
          operationId: "postHeliusWebhook",
          parameters: [
            {
              name: "Authorization",
              in: "header",
              required: false,
              schema: { type: "string" },
              description: "Bearer token igual a HELIUS_WEBHOOK_SECRET",
            },
            {
              name: "x-webhook-secret",
              in: "header",
              required: false,
              schema: { type: "string" },
              description: "Alternativa al header Authorization",
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  description: "Payload nativo Helius (transacciones / eventos)",
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Procesado",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/HeliusWebhookResponse" },
                },
              },
            },
            "401": { description: "Secreto inválido", content: errorContent() },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
      "/set-webhook-url": {
        post: {
          tags: ["Webhooks comercio (Web2)"],
          summary: "Configurar URL de webhook Web2 y rotar el secreto HMAC",
          description:
            "Requiere JWT `type: company`. Guarda `webhook_url` en la compañía y **sustituye** `webhook_secret` por un valor nuevo (hex) cuando `webhookUrl` no está vacío; la respuesta devuelve el secreto **una sola vez** (como Stripe). Si `webhookUrl` es cadena vacía, pone URL y secreto en NULL (desactiva envíos). Los POST salientes usan `generateWebhookSignature`: cabecera `X-Webhook-Signature` con valor `timestamp,signature` (HMAC-SHA256 de `timestamp.payload` en UTF-8). Activar envíos: `MERCHANT_WEBHOOK_W2_ENABLED=true` en el servidor.",
          operationId: "postSetWebhookUrl",
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SetWebhookUrlRequest" },
              },
            },
          },
          responses: {
            "200": {
              description:
                "URL actualizada. `webhookSecret` es el nuevo plano solo en esta respuesta (o null si desactivaste).",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/SetWebhookUrlResponse" },
                },
              },
            },
            "400": {
              description: "Cuerpo inválido (falta webhookUrl o URL mal formada)",
              content: errorContent(),
            },
            "403": {
              description: "Token de compañía requerido",
              content: errorContent(),
            },
            "404": { description: "Compañía no encontrada", content: errorContent() },
            "500": { description: "Error interno", content: errorContent() },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "JWT obtenido en POST /auth (company) o emitido para admin.",
        },
      },
      schemas: {
        HealthResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string" },
            service: { type: "string", example: "merso-rwa-api" },
          },
        },
        PingResponse: {
          type: "object",
          properties: {
            success: { type: "boolean" },
            message: { type: "string", example: "pong" },
            service: { type: "string" },
          },
        },
        AuthRequest: {
          type: "object",
          required: ["company_id", "api_key"],
          properties: {
            company_id: { type: "string", format: "uuid" },
            api_key: { type: "string" },
          },
        },
        AuthSuccess: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            authResult: {
              type: "object",
              properties: {
                token: { type: "string" },
                expires_at: { type: "string", format: "date-time" },
              },
            },
          },
        },
        SetWebhookUrlRequest: {
          type: "object",
          description:
            "Incluye `webhookUrl` **o** `webhook_url` (al menos uno debe estar presente en el JSON).",
          properties: {
            webhookUrl: {
              type: "string",
              description:
                "URL HTTPS (o http en dev) donde la API hará POST con eventos Web2. Cadena vacía desactiva webhook y borra el secreto.",
            },
            webhook_url: {
              type: "string",
              description: "Mismo significado que `webhookUrl` (snake_case).",
            },
          },
        },
        SetWebhookUrlResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            webhookUrl: {
              type: "string",
              nullable: true,
              description: "NULL si se desactivó el webhook.",
            },
            webhookSecret: {
              type: "string",
              nullable: true,
              description:
                "Secreto plano nuevo solo en esta respuesta; verificar cabecera `X-Webhook-Signature` = `timestamp,signature` (ver `generateWebhookSignature`). NULL si desactivaste.",
            },
          },
        },
        MersoPrepareWsolWrapRequest: {
          type: "object",
          required: ["userAddress"],
          properties: {
            userAddress: {
              type: "string",
              description:
                "Wallet del usuario (Base58); debe firmar la transacción devuelta.",
            },
            tokenAddress: {
              type: "string",
              description: "Mint WSOL; por defecto `default_token` de la compañía.",
            },
            lamports: {
              type: "string",
              description:
                "Opcional. Lamports exactos a envolver. No combinar con `needAtLeastWsolLamports`.",
            },
            needAtLeastWsolLamports: {
              type: "string",
              description:
                "Opcional. Si el saldo WSOL en el ATA es menor, se prepara wrap del déficit (si el SOL nativo alcanza). Si ya hay suficiente, `wrapNeeded: false`. No combinar con `lamports`.",
            },
          },
        },
        MersoPrepareWsolWrapResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            wrapNeeded: {
              type: "boolean",
              description:
                "Si false, no hay `transactionBase64` (saldo WSOL ya suficiente).",
            },
            transactionBase64: { type: "string" },
            blockhash: { type: "string" },
            lastValidBlockHeight: { type: "number" },
            wrapLamports: { type: "string" },
            nativeBalanceLamports: { type: "string" },
            nativeReserveLamports: { type: "string" },
            wsolAta: { type: "string" },
            wsolBalanceBeforeLamports: { type: "string" },
            itemMintAddress: { type: "string" },
            message: { type: "string" },
          },
        },
        MersoBuyItemRequest: {
          type: "object",
          required: ["itemId", "itemPrice", "userAddress"],
          properties: {
            itemId: {
              type: "string",
              description: "Identificador del ítem (numérico como string)",
            },
            itemPrice: {
              type: "string",
              description: "Precio en unidades del token (entero como string)",
            },
            userAddress: { type: "string", description: "Wallet comprador (Base58)" },
            paymentMode: {
              type: "string",
              enum: ["PNPL", "UPFRONT"],
              description: "Si se omite, se usa `default_payment_mode` de la compañía",
            },
            tokenAddress: {
              type: "string",
              description: "Mint SPL; por defecto mint de la compañía",
            },
            nonce: { type: "string", description: "Opcional; por defecto timestamp" },
            tokenProgram: {
              type: "string",
              description: "Program ID del token (opcional)",
            },
          },
        },
        MersoPrepareWsolPurchaseRequest: {
          type: "object",
          required: ["itemId", "itemPrice", "userAddress", "phase"],
          properties: {
            phase: {
              type: "string",
              enum: ["wrap", "wrap_topup", "buy"],
              description:
                "`wrap`: SOL nativo→ATA (hasta itemPrice o mitad en PNPL dos pasos). `wrap_topup`: completar ATA hasta itemPrice (solo PNPL dos pasos). `buy`: compra sin wrap nativo en esa tx.",
            },
            itemId: { type: "string" },
            itemPrice: { type: "string" },
            userAddress: { type: "string" },
            paymentMode: { type: "string", enum: ["PNPL", "UPFRONT"] },
            tokenAddress: { type: "string" },
            nonce: { type: "string" },
            tokenProgram: { type: "string" },
            bnplWsolTwoStepUx: {
              type: "boolean",
              description:
                "Opcional PNPL: activa modo dos pasos (wrap ~50 %, luego wrap_topup, luego buy sin SOL nativo en buy). Equivale a env `BNPL_WSOL_TWO_STEP_UX`.",
            },
          },
        },
        MersoBuyItemPnplResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            paymentMode: { type: "string", example: "PNPL" },
            loanId: { type: "string", format: "uuid" },
            itemSaleId: { type: "string", format: "uuid" },
            loanPda: { type: "string" },
            usedDigestPda: { type: "string" },
            transactionBase64: { type: "string" },
            blockhash: { type: "string" },
            lastValidBlockHeight: { type: "number" },
            digestHex: { type: "string" },
            recommendedSkipPreflight: {
              type: "boolean",
              description:
                "Si true, la API extendió la ALT en este mismo request: el cliente debe enviar la v0 con skipPreflight (una sola tx; evita simulación con ALT desfasada entre nodos).",
            },
            itemMintAddress: {
              type: "string",
              description:
                "Mint usado en la compra (misma lógica que tokenAddress / default_token).",
            },
            itemPriceRaw: {
              type: "string",
              description:
                "Precio en unidades mínimas del token (mismo valor que itemPrice en el body).",
            },
            itemTokenDecimals: {
              type: "integer",
              description:
                "Decimales del mint (p. ej. 9 para WSOL). Para mostrar importe en la UI del cliente.",
            },
            itemTokenSymbolHint: {
              type: "string",
              description:
                "Sugerencia de símbolo cuando es conocido (p. ej. SOL para WSOL). Vacío para mints arbitrarios.",
            },
            itemPriceFormatted: {
              type: "string",
              description:
                "Precio en unidades humanas (p. ej. 1 para 1 SOL con 9 decimales). La wallet puede seguir mostrando programa desconocido; el cliente puede mostrar este resumen antes de firmar.",
            },
            itemPriceUiLabel: {
              type: "string",
              description:
                "Precio listo para UI de confirmación, p. ej. `1.5 SOL` cuando `itemTokenSymbolHint` es SOL; si no hay hint, coincide con `itemPriceFormatted`.",
            },
            bnplDownPaymentBps: {
              type: "integer",
              example: 5000,
              description:
                "50% del precio: importe cobrado en esta firma hacia el pool (mismo criterio que otros mints SPL).",
            },
            bnplDownPaymentRaw: { type: "string" },
            bnplDownPaymentFormatted: { type: "string" },
            bnplDeferredInstallmentCount: {
              type: "integer",
              example: 4,
              description:
                "Cuotas del 50% restante (split on-chain = precio/8 por cuota).",
            },
            bnplDeferredEachRaw: { type: "string" },
            bnplDeferredEachFormatted: { type: "string" },
            bnplDeferredTotalRaw: { type: "string" },
            bnplDeferredTotalFormatted: { type: "string" },
            bnplPaymentPlanUiLabel: {
              type: "string",
              description:
                "Texto único para UI: 50% en esta firma + 4 cuotas del resto, en unidades del token (SOL u otro mint), sin desglose técnico WSOL/wrap.",
            },
            nativeSolToken2022WalletHintEs: {
              type: "string",
              description:
                "Solo mint SOL Token-2022 (9pan…), modo PNPL: cómo leer nativo + token en la wallet frente al 50 % pool y delegación.",
            },
            message: { type: "string" },
          },
        },
        MersoBuyItemUpfrontResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            paymentMode: { type: "string", example: "UPFRONT" },
            itemSaleId: { type: "string", format: "uuid" },
            upfrontPurchaseId: { type: "string", format: "uuid" },
            usedDigestPda: { type: "string" },
            transactionBase64: { type: "string" },
            blockhash: { type: "string" },
            lastValidBlockHeight: { type: "number" },
            digestHex: { type: "string" },
            recommendedSkipPreflight: {
              type: "boolean",
              description:
                "Si true, la API extendió la ALT en este mismo request (UPFRONT v0+ALT, misma autoridad que BNPL_ALT_*); el cliente debe enviar la tx con skipPreflight.",
            },
            itemMintAddress: {
              type: "string",
              description:
                "Mint usado en la compra (misma lógica que tokenAddress / default_token).",
            },
            itemPriceRaw: {
              type: "string",
              description:
                "Precio en unidades mínimas del token (mismo valor que itemPrice en el body).",
            },
            itemTokenDecimals: {
              type: "integer",
              description:
                "Decimales del mint (p. ej. 9 para WSOL). Para mostrar importe en la UI del cliente.",
            },
            itemTokenSymbolHint: {
              type: "string",
              description:
                "Sugerencia de símbolo cuando es conocido (p. ej. SOL para WSOL). Vacío para mints arbitrarios.",
            },
            itemPriceFormatted: {
              type: "string",
              description:
                "Precio en unidades humanas. La wallet puede seguir mostrando token desconocido en CPI; el cliente puede mostrar este resumen antes de firmar.",
            },
            itemPriceUiLabel: {
              type: "string",
              description:
                "Precio listo para UI de confirmación (p. ej. `1 SOL` con sufijo cuando el mint es WSOL).",
            },
            upfrontPaymentSummaryUiLabel: {
              type: "string",
              description:
                "Pago al contado: 100% del precio en unidades del token (misma semántica que otros mints; no desglosa movimientos internos SPL).",
            },
            nativeSolToken2022WalletHintEs: {
              type: "string",
              description:
                "Solo mint SOL Token-2022 (9pan…), modo UPFRONT: la wallet puede mostrar ~mitad del movimiento en «SOL» nativo y parte en el mint 9pan…; el cobro del ítem sigue siendo el 100 % (itemPriceRaw / itemPriceUiLabel).",
            },
            message: { type: "string" },
          },
        },
        MersoBnplConfirmRequest: {
          type: "object",
          required: ["loanId", "signature"],
          properties: {
            loanId: { type: "string", format: "uuid" },
            signature: {
              type: "string",
              description: "Firma de la tx en Solana (Base58)",
            },
          },
        },
        MersoUpfrontConfirmRequest: {
          type: "object",
          required: ["itemSaleId", "signature"],
          properties: {
            itemSaleId: { type: "string", format: "uuid" },
            signature: { type: "string" },
          },
        },
        SuccessFlag: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
          },
        },
        MasterStatusResponse: {
          type: "object",
          properties: {
            success: { type: "boolean" },
            status: { type: "boolean", description: "master activo" },
            data: { type: "object", additionalProperties: true },
          },
        },
        HeliusWebhookResponse: {
          type: "object",
          properties: {
            success: { type: "boolean" },
            reconciled: {
              type: "boolean",
              description: "Si se enlazó alguna firma con un préstamo",
            },
          },
        },
        ErrorBody: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            message: { type: "string" },
            code: { type: "string" },
            error: { type: "string" },
          },
        },
        LoanRow: {
          type: "object",
          description:
            "Tabla `loans` (solo BNPL). Estados: `tx_built` (borrador), `submitted` (tx enviada), `failed`/`cancelled` (reconstruir compra). Tras compra OK on-chain: `in_progress` (antes `confirmed`). Cierre: `done` (antes `completed`, préstamo saldado en cadena) o `terminated` (antes `liquidated`, impago). No aplica a upfront.",
          properties: {
            id: { type: "string", format: "uuid" },
            company_id: { type: "string", format: "uuid" },
            user_id: { type: "string", format: "uuid" },
            deployment_id: { type: "string", format: "uuid" },
            network_id: { type: "integer" },
            loan_pda: { type: "string" },
            customer_wallet: { type: "string" },
            buyer_wallet: { type: "string" },
            item_id: { type: "string" },
            item_mint: { type: "string" },
            item_price_u64: { type: "string" },
            nonce: { type: "string" },
            status: {
              type: "string",
              description:
                "Flujo típico: tx_built → submitted → in_progress. Cierre: done (cuotas saldadas on-chain) o terminated (liquidación por impago). Reintentos: tx_built desde failed/cancelled.",
            },
            purchase_tx_signature: { type: "string", nullable: true },
            installments_remaining: {
              type: "integer",
              nullable: true,
              description:
                "Cuotas restantes según cuenta on-chain `BnplLoan` (Anchor / worker). Requiere migración 002.",
            },
            unpayment_number: {
              type: "integer",
              nullable: true,
              description:
                "Contador de impagos on-chain (`RwaUnpaymentRecorded`). Requiere migración 002.",
            },
            loan_completed_on_chain: {
              type: "boolean",
              description:
                "Espejo del flag `BnplLoan.completed` en cadena (no es el valor de columna `status`, que usa `done`). Requiere migración 002 (por defecto false).",
            },
            created_at: { type: "string", format: "date-time" },
            updated_at: { type: "string", format: "date-time" },
          },
        },
        UserLoansResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            loans: { type: "array", items: { $ref: "#/components/schemas/LoanRow" } },
            page: { type: "integer" },
            limit: { type: "integer" },
            total: { type: "integer" },
          },
        },
        LoanDetailResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            data: { $ref: "#/components/schemas/LoanRow" },
          },
        },
        LoanTransactionRow: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            loan_id: { type: "string", format: "uuid" },
            network_id: { type: "integer" },
            hash: { type: "string" },
            tx_kind: { type: "string" },
            created_at: { type: "string", format: "date-time" },
          },
        },
        LoanTransactionsResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            data: {
              type: "array",
              items: { $ref: "#/components/schemas/LoanTransactionRow" },
            },
          },
        },
      },
    },
  };
}

function errorContent(): Record<string, unknown> {
  return {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorBody" },
    },
  };
}
