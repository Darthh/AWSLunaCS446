import { randomBytes } from "node:crypto";
import {
  AdminCreateUserCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";

const [UserPoolId, email] = process.argv.slice(2);
if (!UserPoolId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? "")) {
  throw new Error("Pass the class user pool ID and the owner's email address.");
}
const client = new CognitoIdentityProviderClient({});
const Password = `Aa9!${randomBytes(24).toString("hex")}`;
await client.send(new AdminCreateUserCommand({
  UserPoolId, Username: email, TemporaryPassword: Password, MessageAction: "SUPPRESS",
  UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }],
}));
await client.send(new AdminSetUserPasswordCommand({ UserPoolId, Username: email, Password, Permanent: true }));
console.log("Cognito account created. The owner can set their password with "Forgot password?" in the sign-in dialog.");
