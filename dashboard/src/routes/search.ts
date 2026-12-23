/**
 * Search-param schemas. Every field uses zod's `.catch()` so an invalid or
 * missing value falls back to its default instead of throwing — TanStack
 * Router calls `validateSearch` on every navigation, and a throw there would
 * break a deep link instead of just ignoring the bad param.
 */
import { z } from "zod"

/**
 * zod 4 types the input of a `.catch()` field as `unknown`, which TanStack
 * Router reads as "this search param is required". Every field here falls
 * back, so none is: expose the object with optional input.
 */
const search = <S extends z.ZodObject>(schema: S) =>
  schema as unknown as z.ZodType<z.output<S>, Partial<z.output<S>>>

/** The task whose path is on screen. */
export const RoutingSearch = search(z.object({ task: z.string().optional().catch(undefined) }))
/** The account whose windows are on screen. */
export const AccountsSearch = search(z.object({ account: z.string().optional().catch(undefined) }))
