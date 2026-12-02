export type TravelPlanningInput = {
  origin: string;
  destination: string;
  departure: string;
  returnDate: string;
  travelers: string;
  budget: string;
  preferences: string;
};

export function buildTravelPlanningPrompt(
  trip: TravelPlanningInput,
  providers?: Record<string, boolean | string>
): string;
