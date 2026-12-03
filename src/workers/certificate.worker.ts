/// <reference lib="webworker" />
import { analyseOwnedCertificates } from '../engine/certificateDecision';
import { analyseActivePostRoll } from '../engine/certificateReroll';
import { algorithmIssues } from '../engine/settingsValidation';
import { authenticatePotential } from '../engine/potential';
import type { AppData } from '../types';

interface Request {
  id: number;
  data: AppData;
  activePostRollId?: string;
  /** 'target': the best owned certificate for one item (targetId). */
  mode?: 'owned' | 'postRoll' | 'target';
  targetId?: string;
}

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, data, activePostRollId } = event.data;
  try {
    const issues=algorithmIssues(data.settings);
    if(issues.length)throw new Error('Correct invalid settings before using certificate advice: '+issues.join('; '));
    if(event.data.mode==='target')self.postMessage({id,target:authenticatePotential(data,event.data.targetId??'')??null});
    else if(event.data.mode==='postRoll')self.postMessage({id,postRoll:analyseActivePostRoll(data,activePostRollId)});
    else self.postMessage({id,decisions:analyseOwnedCertificates(data)});
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};

