import { defineAuth } from "@aws-amplify/backend";

/**
 * ContractDrift Studio Authentication (AWS Amplify Gen 2 Free Tier)
 * Email/password authentication for personal & team snapshot vaults.
 * Public demo mode runs 100% locally in-browser via WebWorker + IndexedDB
 * without requiring sign-in, ensuring zero-friction Ship Gate verification.
 */
export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: "CODE",
      verificationEmailSubject: "Verify your ContractDrift Studio vault account",
      verificationEmailBody: (createCode) =>
        `Enter this verification code to unlock your AWS Amplify ContractDrift Studio team vault: ${createCode()}`,
    },
  },
});
