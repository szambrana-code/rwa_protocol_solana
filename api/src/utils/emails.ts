import { sendEmail } from "./email-config.js";
import { generateAgreementDocument } from "./docs.js";
import { logger } from "./logger.js";

export async function sendWeeklyPaymentEmail(
  userEmail: string,
  companyName: string,
  itemId: string,
  itemPaymentNumber: string,
  weeksLeft: string
) {
  await sendEmail(
    userEmail as string,
    "Weekly payment received – you're one step closer ",
    `Hey!,
  
  Good news — your weekly payment for ${companyName}, item number ${itemId} has been successfully processed.
  
  - Payment received: ${itemPaymentNumber}
  - Weeks left: ${weeksLeft}
  
  Keep it up! Once all payments are complete, your final item will automatically be yours.
  
  Thanks for staying on track — you're almost there!
  
  Cheers,
  MERSO Support Team`,
    `<p>Hey!</p>
  
  <p>Good news — your weekly payment for <b>${companyName}</b>, item number <b>${itemId}</b> has been successfully processed.</p>
  
  <ul>
  <li>Payment received: <b>${itemPaymentNumber}</b></li>
  <li>Weeks left: <b>${weeksLeft}</b></li>
  </ul>
  
  <p>Keep it up! Once all payments are complete, your <b>final item</b> will automatically be yours.</p>
  
  <p>Thanks for staying on track — you're almost there!</p>
  
  <p>Cheers,<br>
  <b>MERSO Support Team</b></p>`
  );
}

export async function sendFinalPaymentEmail(
  userEmail: string,
  companyName: string,
  itemId: string
) {
  await sendEmail(
    userEmail as string,
    "You did it – your item is paid in full ",
    `Hey!,
  
  Congratulations — all your payments for ${companyName} - ${itemId} are complete!
  
  Thanks for using MERSO to make it happen — we hope you enjoyed the experience.
  
  Ready for your next move?
  
  Game on,
  MERSO Support Team`,
    `<p>Hey!</p>
  
  <p>Congratulations — all your payments for <b>${companyName} - ${itemId}</b> are complete!</p>
  
  <p>Thanks for using <b>MERSO</b> to make it happen — we hope you enjoyed the experience.</p>
  
  <p>Ready for your next move?</p>
  
  <p>Game on,<br>
  <b>MERSO Support Team</b></p>`
  );
}

export async function sendPaymentFailedEmail(
  userEmail: string,
  collectionName: string,
  itemId: string
) {
  await sendEmail(
    userEmail as string,
    "Payment failed – let's fix it before you lose your item",
    `Hey!,
    
    We couldn't process your weekly payment for ${collectionName}, item number ${itemId}. Don't worry — this happens sometimes, we'll automatically try again in the next few days.
    
    No action needed for now. Just make sure your wallet has enough funds available to avoid losing your item.
    
    If payment isn't received, your item may be revoked according to your agreement.
    
    Let's get you back on track — you're almost at the finish line.
    
    MERSO Support Team`,
    `<p>Hey!</p>
    
    <p>We couldn't process your weekly payment for <b>${collectionName}</b>, item number <b>${itemId}</b>. Don't worry — this happens sometimes, we'll automatically <b>try again in the next few days</b>.</p>
    
    <p>No action needed for now. Just make sure your wallet has enough funds available to avoid losing your item.</p>
    
    <p>If payment isn't received, your <b>item may be revoked</b> according to your agreement.</p>
    
    <p>Let's get you back on track — you're almost at the finish line.</p>
    
    <p><b>MERSO Support Team</b></p>`
  );
}

export async function sendItemRemovedEmail(
  userEmail: string,
  companyName: string,
  itemId: string
) {
  await sendEmail(
    userEmail as string,
    "Payment missed – your item has been removed from your account",
    `Hey!,
  
  Unfortunately, your payment plan for ${companyName} - ${itemId} couldn’t be completed, and the grace period has expired.
  
  As per your agreement, ${companyName} has been notified and they will take action.
  
  You can always start a new plan and get back in the game.
  
  We’d still love to have you back when you’re ready.
  
  MERSO Support Team`,
    `<p>Hey!</p>
  
  <p>Unfortunately, your payment plan for <b>${companyName} - ${itemId}</b> couldn’t be completed, and the grace period has expired.</p>
  
  <p>As per your agreement, <b>${companyName}</b> has been notified and they will take action.</p>
  
  <p>You can always start a new plan and get back in the game.</p>
  
  <p>We’d still love to have you back when you’re ready.</p>
  
  <p><b>MERSO Support Team</b></p>`
  );
}

export async function sendTokenPurchaseEmail(userEmail: string, userAddress: string) {
  let agreementURL: string | null = null;
  try {
    agreementURL = await generateAgreementDocument(userEmail, userAddress);
  } catch (err: unknown) {
    logger.warn("BNPL purchase email: agreement document skipped", {
      event_type: "email_agreement_doc_skipped",
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const agreementText = agreementURL
    ? `Before we proceed, please review your agreement below\n${agreementURL}`
    : "Your purchase agreement will be available in your MERSO account.";

  const agreementHtml = agreementURL
    ? `<p>Before we proceed, please review your <b>agreement</b> below<br>
      <a href="${agreementURL}">View Contract Link</a></p>`
    : `<p>Your purchase agreement will be available in your <b>MERSO</b> account.</p>`;

  await sendEmail(
    userEmail,
    "Your MERSO purchase is confirmed – here's what's next",
    `Hey!,
  
      Awesome — your purchase through MERSO is confirmed! You've just paid 50% upfront for your item and now you're on your way to full ownership.

      Now we start a four-week payment plan to complete the purchase.
  
      ${agreementText}
  
      Your next payment will be automatically charged in 7 days.
  
      Welcome to the new way to own gaming assets — flexible, secure, and on your terms.
  
      Game on,
      MERSO Team`,
    `<p>Hey!,</p>
  
      <p>Awesome — your purchase through <b>MERSO</b> is confirmed! You've just paid 50% upfront for your item and now you're on your way to full ownership.</p>
  
      <p>Now we start a four-week payment plan to complete the purchase.</p>
  
      ${agreementHtml}
  
      <p>Your next payment will be automatically charged in 7 days.</p>
  
      <p>Welcome to the new way to own gaming assets — flexible, secure, and on your terms.</p>
  
      <p>Game on,<br>
      <b>MERSO Team</b></p>`
  );
}

export async function sendUpfrontTokenPurchaseEmail(
  userEmail: string,
  itemId: string,
  itemPrice: string,
  transactionHash: string
) {
  const purchaseDate = new Date().toLocaleDateString();
  await sendEmail(
    userEmail as string,
    "Payment successful – your item is yours ",
    `Hey!,

  Congratulations! Your payment has been processed successfully.

  Purchase confirmed:
  - Item ID: ${itemId}
  - Amount paid: ${itemPrice} Tokens
  - Transaction hash: ${transactionHash}
  - Purchase date: ${purchaseDate}

  Thank you for your purchase!

  Cheers,
  MERSO Support Team`,
    `<p>Hey!</p>

  <p>Congratulations! Your full payment has been processed successfully.</p>

  <p><b>Purchase confirmed:</b></p>
  <ul>
  <li>Item ID: <b>${itemId}</b></li>
  <li>Amount paid: <b>${itemPrice} Tokens</b></li>
  <li>Transaction hash: <b>${transactionHash}</b></li>
  <li>Purchase date: <b>${purchaseDate}</b></li>
  </ul>

  <p>Thank you for your purchase!</p>

  <p>Cheers,<br>
  <b>MERSO Support Team</b></p>`
  );
}
