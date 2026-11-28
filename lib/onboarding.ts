// Чек-лист «первые шаги» на главной: считается из данных клиента.

export type OnboardingInput = {
  /** Есть ли подключённый номер WhatsApp. */
  waConnected: boolean;
  /** Сколько у клиента найденных компаний. */
  leadsCount: number;
  /** Сколько рассылок уже запускалось (статус не «черновик»). */
  launchedCampaigns: number;
};

export type OnboardingStep = {
  id: "whatsapp" | "leads" | "campaign";
  done: boolean;
  /** Шаг ещё нельзя выполнить: сначала нужны предыдущие. */
  locked: boolean;
};

export type OnboardingState = {
  steps: [OnboardingStep, OnboardingStep, OnboardingStep];
  doneCount: number;
  allDone: boolean;
  /** Первый невыполненный шаг, либо null. */
  current: OnboardingStep["id"] | null;
};

export function onboardingState(i: OnboardingInput): OnboardingState {
  const wa = i.waConnected;
  const leads = i.leadsCount > 0;
  const campaign = i.launchedCampaigns > 0;
  const steps: OnboardingState["steps"] = [
    { id: "whatsapp", done: wa, locked: false },
    { id: "leads", done: leads, locked: false },
    { id: "campaign", done: campaign, locked: !(wa && leads) },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return { steps, doneCount, allDone: doneCount === 3, current: steps.find((s) => !s.done)?.id ?? null };
}
