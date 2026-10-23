import { stripeWebhook } from '../_shared/webhook.ts';
import { serve } from '../_shared/runtime.ts';

serve(stripeWebhook);
