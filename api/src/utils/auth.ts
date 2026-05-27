import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { getCompanyById } from "../models/company.model";
import { HttpError } from "../middleware/errorHandler";

export async function authCompany({
  company_id,
  api_key,
}: {
  company_id: string;
  api_key: string;
}): Promise<{ token: string; expires_at: string }> {
  if (!company_id || !api_key) {
    throw new HttpError(400, "Missing company_id or api_key", "AUTH_MISSING_FIELDS");
  }

  const company = await getCompanyById(company_id);
  if (!company) {
    throw new HttpError(404, "Company not found", "COMPANY_NOT_FOUND");
  }

  const apiKeyMatches = await bcrypt.compare(api_key, company.api_key);
  if (!apiKeyMatches) {
    throw new HttpError(401, "Invalid api_key", "INVALID_API_KEY");
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const expirationTime = issuedAt + 60 * 60 * 12;

  const payload = {
    type: "company" as const,
    company_id,
    expires_at: new Date(expirationTime * 1000).toISOString(),
  };

  const token = jwt.sign(payload, company.jwt_secret, { expiresIn: "12h" });

  return {
    token,
    expires_at: new Date(expirationTime * 1000).toISOString(),
  };
}
