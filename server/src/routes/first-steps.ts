import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { firstSteps } from '../services/system/first-steps.js';

export const firstStepsRouter = Router();
firstStepsRouter.use(requireAuth);

/** Cosa manca a chi inizia: i propri passi e, per chi gestisce gli utenti, a che punto sono gli agenti. */
firstStepsRouter.get('/', (req, res) => { res.json(firstSteps(req.user!)); });
