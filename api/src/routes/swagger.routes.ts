import { Router } from "express";
import swaggerUi from "swagger-ui-express";
import { getOpenApiSpec } from "../config/openapi-spec";

const router = Router();
const spec = getOpenApiSpec();

router.get("/api-docs.json", (_req, res) => {
  res.json(spec);
});

router.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(spec, {
    customCss: ".swagger-ui .topbar { display: none }",
    customSiteTitle: "Merso RWA API",
  })
);

export default router;
