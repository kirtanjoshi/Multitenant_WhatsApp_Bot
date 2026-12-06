import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
/** Anyone may call this route (or every route of this class): no login needed */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
