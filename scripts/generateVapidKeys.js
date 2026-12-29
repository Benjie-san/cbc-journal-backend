const webPush = require("web-push");

const keys = webPush.generateVAPIDKeys();
console.log("Add these lines to your backend .env (keep VAPID_PRIVATE_KEY secret):");
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log("VAPID_SUBJECT=mailto:dev.benjamin.perez@gmail.com");
