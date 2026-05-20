import { getCompanyById } from "../models/company.model";
import { logger } from "../utils/logger";
import { generateWebhookSignature } from "../utils/webhook-signature";

//TODO: Change "game" to "project". "player" to "user".
export async function createAssetDeletionEvent(
  projectId: string,
  userEmail: string,
  userId: string,
  itemId: string,
  itemName: string
) {
  try {
    const project = await getCompanyById(projectId);
    if (!project) {
      logger.warn("Project/Company not found", {
        event_type: "asset_deletion_event_stop",
        project_id: projectId,
      });
      throw new Error(`Project/Company not found for ${projectId}`);
    }

    const projectName = project?.name;

    logger.info("Creating asset deletion event", {
      event_type: "asset_deletion_event",
      project_id: projectId,
      project_name: projectName,
      user_email: userEmail,
      user_id: userId,
      item_id: itemId,
    });

    const webhookPayload = {
      event: "asset.payment_failure",
      timestamp: new Date().toISOString(),
      data: {
        project_id: projectId,
        game_name: projectName,
        player_email: userEmail,
        item_id: itemId,
        item_name: itemName,
        reason: "Payment failed 6 times in a row",
      },
    };

    const webhookUrl = project?.webhook_url;

    if (webhookUrl) {
      const payloadString = JSON.stringify(webhookPayload);
      const webhookSecret = project?.webhook_secret;

      if (!webhookSecret) {
        logger.warn("No webhook_secret found for project", {
          event_type: "asset_deletion_event_stop",
          project_id: projectId,
          project_name: projectName,
        });
        throw new Error(`Webhook secret not found for ${projectName}`);
      }

      const signature = generateWebhookSignature(payloadString, webhookSecret);

      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Signature": signature,
        },
        body: payloadString,
      });

      if (!response.ok) {
        logger.warn("Webhook delivery failed", {
          event_type: "asset_deletion_event_call_failed",
          project_id: projectId,
          project_name: projectName,
          status: response.status,
          status_text: response.statusText,
          webhook_url: webhookUrl,
        });

        throw new Error(`Webhook call failed. ProjectId: ${projectId}`);
      } else {
        logger.info("Project notified successfully for asset deletion", {
          event_type: "asset_deletion_event_call_successfully",
          project_id: projectId,
          project_name: projectName,
          status: response.status,
          webhook_url: webhookUrl,
        });
      }
    } else {
      logger.info("No webhook URL configured for game", {
        event_type: "asset_deletion_event_stop",
        project_id: projectId,
        project_name: projectName,
      });
      throw new Error(`Webhook URL for ${projectName} is not configured`);
    }

    logger.info("Asset deletion event sent successfully", {
      event_type: "asset_deletion_event_success",
      project_id: projectId,
      project_name: projectName,
    });
  } catch (error) {
    logger.error("Error creating asset deletion event", error as Error, {
      event_type: "asset_deletion_event_error",
      project_id: projectId,
    });
  }
}
