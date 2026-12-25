import { defineBackend } from "@aws-amplify/backend";
import { auth } from "./auth/resource";
import { data } from "./data/resource";

/**
 * ContractDrift Studio Backend Definition (AWS Amplify Gen 2)
 * Deploy locally to an ephemeral personal sandbox:
 *   npx ampx sandbox
 * Deploy to production via Amplify Hosting Git Push using amplify.yml.
 */
export const backend = defineBackend({
  auth,
  data,
});
