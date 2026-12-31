import { type NextFunction, type Request, type Response } from 'express';

import { missingBlog } from './missing-blog';

describe('missingBlog', () => {
  it.each([true, false])('answers a hidden overview directly (%s)', async missing => {
    const read = jest.fn().mockResolvedValue(missing);
    const next = jest.fn();
    const res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      send: jest.fn(),
    };
    await missingBlog(read)(
      { method: 'GET', path: '/blog', headers: { 'accept-language': 'de' } } as Request,
      res as unknown as Response,
      next as NextFunction,
    );
    expect(read).toHaveBeenCalledWith(process.env['SSR_API_BASE_URL'], 'de');
    if (missing) {
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.send).toHaveBeenCalledWith('Not Found');
      expect(next).not.toHaveBeenCalled();
    } else {
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.send).not.toHaveBeenCalled();
    }
  });
});
