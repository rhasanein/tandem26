import {setGlobalOptions} from "firebase-functions/v2";

// Cost guardrail: cap how many instances each function can scale to.
setGlobalOptions({maxInstances: 10});

export {createProfile} from "./profiles";
