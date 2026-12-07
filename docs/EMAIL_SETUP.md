# Email EPUBs to Kindle

Pagebound 0.6 includes **Send EPUB to Kindle** for one article and **Email EPUB to Kindle** for a collection. The generated EPUB is attached to an email from your own configured sender to the Kindle document address you enter in the app. You no longer need to download and upload the file for this route.

The extension needs a running delivery service. This package does not contain a hosted sending account or preconfigured credentials. Initial setup is done on your own computer. Keep the mail-service folder separate from the extension folder so SMTP credentials never enter the extension build.

## One-time setup

1. Install or reload the updated Chromium extension using its extracted folder with `manifest.json` at the root.
2. Extract the **Pagebound_Mail_Service** download into a different permanent folder. Use Node.js 22 or later.
3. In a terminal in the mail-service folder, run:

```bash
npm ci --omit=dev
npm run setup:mail
npm run mail
```

The interactive setup asks for your sender address, an optional default Kindle address, SMTP host/port/login, and SMTP app password. You can leave the default Kindle address blank and enter or change it in the app. Enter credentials locally, not in ChatGPT. The password is hidden on a supported interactive terminal. Setup creates a random delivery API key and writes private configuration to `server/local-config.json` with restrictive file permissions. It refuses to overwrite an existing configuration. Keep the terminal/service running while submitting an email.

4. In your Amazon account, open **Content & Devices → Preferences → Personal Document Settings**. Find your Kindle’s Send to Kindle email address. Add the configured sender to **Approved Personal Document Email List**. This is required by Amazon, not controlled by Pagebound.
5. In Pagebound, open **Kindle email setup**. Enter `http://127.0.0.1:8931` and the delivery API key printed by local setup. Confirm that you approved the sender, then choose **Save and connect**. The app displays the configured sender. Enter your destination in the visible **Kindle email address** field in the reading queue. It is saved on this browser and used for both article and collection emails.

If the browser asks for access to the local delivery service, grant it. The extension requests the service host only during setup. Browser-specific local network restrictions and permission prompts have not been verified in an installed extension here.

## Gmail example

For a Gmail account that supports app passwords, enable 2-Step Verification, then create an app password using Google’s account settings. Use your full Gmail address as the sender and SMTP login, `smtp.gmail.com`, port `587`, and the app password in local setup. Gmail’s ordinary account password is not the setup credential. Setup removes spaces from a pasted Gmail app password.

Some accounts do not offer app passwords, including accounts restricted by an administrator or certain security configurations. This version supports SMTP username/app-password authentication; OAuth-only providers need an additional authentication adapter. It does not implement “Sign in with Google.”

Use the actual authenticated sender address, especially with Gmail; some providers rewrite unverified aliases. Approve that actual sender in your Kindle settings.

## Daily use

- Fetch an article, review its formatting, and download its article images if you want them included offline.
- Enter or edit **Kindle email address** in the reading queue. Use your own `@kindle.com` (or `@free.kindle.com`) address, check the sender shown below, and choose **Send EPUB to Kindle**. Other email domains and multiple recipients are rejected.
- For multiple articles, select them, open the collection dialog, set the title, and choose **Email EPUB to Kindle**. One collection EPUB becomes one attachment, sent to the same Kindle email field.
- Keep the Kindle online so Amazon can convert and deliver it. Amazon may request verification of a new sending address; check your email if the document does not appear.

The service accepts one EPUB per request, capped at **20 MiB** to leave room for MIME encoding and mail-provider limits. This operational limit is below Amazon’s documented 50 MB email limit. Large collections can be split or exported without images.

## Submission history and retries

**Accepted by email provider** means your SMTP provider accepted the message. It is not confirmation of Amazon conversion, a device download, or reading.

When the browser loses a response, history offers **Check status** and **Retry same submission**. A retry uses the same submission ID and exact EPUB. The service stores the outcome and original destination on disk and will not submit that ID again, including after a service restart. Changing the address field does not redirect an existing retry; click Send for a new submission to the new address. If an SMTP timeout or crash makes the provider outcome uncertain, check your sending account before starting a new copy. Deliberately sending again creates a new ID and may produce another Kindle document.

The server retains submission metadata and hashes, not article bodies or EPUB bytes. Unconfirmed requests retain their exact attachment locally in the extension for retry; confirmed success or failure clears that attachment from the local history record. Other saved article data remains in the reading queue. Do not delete `server/data` while resolving uncertain submissions, because that journal prevents duplicate sends.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Cannot connect | Run `npm run mail`, verify the address/port/API key, and allow service-host access in the extension. |
| Invalid API key | Copy the generated delivery API key, not your SMTP password. The SMTP password belongs only in local service configuration. |
| Sender changed | Review local service configuration and reconnect setup. Change the destination directly in the app’s Kindle email address field. |
| Email not accepted | Check SMTP host, TLS port, app password, authenticated sender, and recipient address. |
| Accepted but Kindle is empty | Check Amazon’s approved sender list, verification/conversion emails, the Kindle address, and device connectivity. |
| Outcome uncertain | Check status and the sender account before creating another send. The service does not automatically resend an uncertain SMTP transaction. |
| EPUB too large | Split the collection or exclude images; use manual upload when appropriate. |

## Running elsewhere

By default the service listens only on `127.0.0.1:8931`. An advanced deployment can use a private host or HTTPS reverse proxy and a persistent private data directory. The extension allows HTTP only for loopback hosts; remote service origins must use HTTPS. The API key permits sends from the configured sender to a valid Kindle address supplied by the authenticated app. It must remain private. The service rejects ordinary email destinations, multiple recipients and arbitrary sender overrides. This is a single-user service, not a multi-user public relay or a commercial bulk-mail service.

Production SMTP requires TLS/STARTTLS and validates certificates. The explicit insecure SMTP option exists only for a loopback test inbox. Logs do not contain the SMTP password, API key or attachment text. Do not package or share actual `server/local-config.json`, `.env`, or delivery-journal files.

## Validation performed

- Local SMTP captured actual single-article and collection emails. Parsed MIME attachments had content type `application/epub+zip`; the delivered attachment bytes matched the generated EPUBs.
- Lost HTTP response after SMTP acceptance was simulated from the app UI. Retrying the same request did not generate another email and retained the original recipient even after the field was changed.
- Duplicate requests across a service restart, simultaneous requests, conflicting IDs, SMTP rejection, uncertain timeout, bad token/origin, destination override, and invalid EPUB input were tested.
- Settings/history persistence and narrow UI layout were exercised in Chromium with the extension’s content security policy.

No real email-provider login, external email, Amazon conversion, or physical Kindle delivery was tested. You still need to configure your account and verify one real delivery.

## Official references

- Amazon supported document formats: https://digprjsurvey.amazon.co.uk/csad/help/node/G5WYD9SAF7PGXRNA
- Amazon Send to Kindle email and limits: https://digprjsurvey.amazon.co.uk/csad/help/node/G7NECT4B4ZWHQ8WV
- Amazon approved senders: https://digprjsurvey.amazon.com/csad/help/node/GX9XLEVV8G4DB28H
- Gmail app passwords: https://support.google.com/mail/answer/185833
- Nodemailer SMTP configuration: https://nodemailer.com/smtp
