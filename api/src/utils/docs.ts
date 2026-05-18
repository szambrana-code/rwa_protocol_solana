import * as dotenv from "dotenv";

import { docs, auth } from "@googleapis/docs";
import { drive } from "@googleapis/drive";
import { Readable } from "stream";

dotenv.config();

function getAuthClient() {
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  const authClient = new auth.GoogleAuth({
    credentials: {
      client_email: process.env.GOOGLE_CLIENT_EMAIL,
      private_key: privateKey,
      project_id: process.env.GOOGLE_PROJECT_ID,
    },
    scopes: [
      "https://www.googleapis.com/auth/documents",
      "https://www.googleapis.com/auth/drive",
    ],
    clientOptions: {
      subject: "dev@merso.io",
    },
  });
  return authClient;
}

function getDriveClient() {
  const authClient = getAuthClient();
  const driveClient = drive({
    version: "v3",
    auth: authClient,
  });
  return driveClient;
}

function getDocsClient() {
  const authClient = getAuthClient();
  const docsClient = docs({
    version: "v1",
    auth: authClient,
  });
  return docsClient;
}

async function copyDocument(documentId: string, newName: string) {
  const driveClient = getDriveClient();
  const response = await driveClient.files.copy({
    fileId: documentId,
    requestBody: {
      name: newName,
    },
  });
  return response.data.id;
}

async function updateDocument(
  documentId: string,
  userEmail: string,
  walletAddress: string
) {
  const data = {
    date: new Date().toLocaleDateString("en-GB", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }),
    user_email: userEmail,
    user_wallet: walletAddress,
  };

  const requests = [];

  for (const [placeholder, value] of Object.entries(data)) {
    requests.push({
      replaceAllText: {
        containsText: {
          text: `{{${placeholder}}}`,
          matchCase: true,
        },
        replaceText: value,
      },
    });
  }

  const docsClient = getDocsClient();
  await docsClient.documents.batchUpdate({
    documentId: documentId,
    requestBody: {
      requests: requests,
    },
  });

  const docURL = `https://docs.google.com/document/d/${documentId}`;
  return docURL;
}

async function deleteDocument(documentId: string) {
  const driveClient = getDriveClient();
  await driveClient.files.delete({
    fileId: documentId,
  });
}

async function moveDocument(documentId: string, parentFolderId: string) {
  const driveClient = getDriveClient();

  const file = await driveClient.files.get({
    fileId: documentId,
    fields: "parents",
  });

  const parents = file.data.parents;

  await driveClient.files.update({
    fileId: documentId,
    addParents: parentFolderId,
    removeParents: parents?.join(","),
  });
}

async function exportDocumentToPDF(
  documentId: string,
  fileName: string,
  parentFolderId: string
) {
  const driveClient = getDriveClient();
  const response = await driveClient.files.export(
    {
      fileId: documentId,
      mimeType: "application/pdf",
    },
    { responseType: "arraybuffer" }
  );

  const bufferStream = new Readable();
  bufferStream.push(Buffer.from(response.data as unknown as string));
  bufferStream.push(null);

  const pdfUploadResponse = await driveClient.files.create({
    requestBody: {
      name: fileName,
      parents: [parentFolderId],
      mimeType: "application/pdf",
    },
    media: {
      mimeType: "application/pdf",
      body: bufferStream,
    },
  });

  await driveClient.permissions.create({
    fileId: pdfUploadResponse.data.id!,
    requestBody: {
      role: "reader",
      type: "anyone",
    },
  });

  const pdfUrl = `https://drive.google.com/file/d/${pdfUploadResponse.data.id}/view?usp=sharing`;
  return pdfUrl;
}

export async function generateAgreementDocument(
  userEmail: string,
  walletAddress: string
) {
  const parentDocId = "1f7TqMnMiZG0_1qUGBnchimGdAvVf0xE_-YS5iGK3XUQ";
  const fileName = `MERSO LICENSE - ${userEmail}`;
  const parentFolderId = "1AQ1em_OlUg_GWU1wsebhp8CzsvEHPHs3";

  const newDocumentId = await copyDocument(parentDocId, fileName);

  await updateDocument(newDocumentId!, userEmail, walletAddress);

  await moveDocument(newDocumentId!, parentFolderId);

  const pdfUrl = await exportDocumentToPDF(
    newDocumentId!,
    fileName,
    parentFolderId
  );

  await deleteDocument(newDocumentId!);

  return pdfUrl;
}