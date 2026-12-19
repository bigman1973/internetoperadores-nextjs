import { AsyncLocalStorage } from 'node:async_hooks';
import type { InvoiceProductionDestination } from './invoice-native-runtime';
import type { InvoiceProviderKey } from './invoice-native-types';
export type NativeInvoiceDestination = InvoiceProductionDestination & { providerKey: InvoiceProviderKey; serviceMonth: string; rootFolderId?: string; pendingFolderId?: string };
export type NativeInvoiceEvidence = { revision: string; publication: { id: string; version: number; hash: string }; sourceHash: string; sourcePin18: string };
export type NativeInvoiceContext = { req: Request; actorId: number; destination: NativeInvoiceDestination | null; expected: NativeInvoiceEvidence };
const scope = new AsyncLocalStorage<NativeInvoiceContext>();
export function invoiceNativeContext(): NativeInvoiceContext {
  const current = scope.getStore();
  if (!current) throw Error('INVOICE_NATIVE_REVIEWED_COMPOSITION_REQUIRED');
  return current;
}
export const invoiceNativeDestinationContext = ():NativeInvoiceDestination => {const d=invoiceNativeContext().destination;if(!d)throw Error('INVOICE_PRODUCTION_DESTINATION_REQUIRED');return d;};
/** Server-only reviewed composition. Never populate this object from body, query,
 * JWT role, acting headers or an unverified metadata cache. Session and native
 * publication are rechecked by the usecase and each DB/Graph boundary. */
export function withInvoiceNativeContext<T>(context: NativeInvoiceContext, fn: () => Promise<T>): Promise<T> {
  return scope.run(Object.freeze({ ...context, destination: context.destination ? Object.freeze({ ...context.destination }) : null, expected: Object.freeze(structuredClone(context.expected)) }), fn);
}
