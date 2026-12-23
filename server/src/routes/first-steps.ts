import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { firstSteps } from '../services/first-steps.js';

export const firstStepsRouter = Router();

/** Cosa manca a chi inizia: i propri passi e, per chi gestisce gli utenti, a che punto sono gli agenti. */
firstStepsRouter.get('/', requireAuth, (req, res) => { res.json(firstSteps(req.user!)); });
