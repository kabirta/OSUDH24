export const WEST_BENGAL_ONLY_MESSAGE: string;
export function isWestBengalPin(pin: unknown): boolean;
export function deliveryEligibility(pin: unknown): {available: boolean; message: string};
