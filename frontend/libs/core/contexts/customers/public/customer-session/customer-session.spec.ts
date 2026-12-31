import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CUSTOMER_SESSION_CHANNEL, CustomerSession } from './customer-session';

const TOKEN = { ts0: 1, ts: 2, nonce: 'n', sig: 's' };

/** jsdom has no BroadcastChannel; this one delivers to the other channels of the same name, as tabs would. */
class Channel {
  public static readonly open: Channel[] = [];
  public onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  constructor(public readonly name: string) {
    Channel.open.push(this);
  }
  public postMessage(data: unknown): void {
    for (const other of Channel.open)
      if (other !== this && other.name === this.name) other.onmessage?.({ data } as MessageEvent);
  }
  public close(): void {
    Channel.open.splice(Channel.open.indexOf(this), 1);
  }
}

@Component({ template: '' })
class Page {
  public readonly session = inject(CustomerSession);
}

describe('customer session of the website', () => {
  let session: CustomerSession;
  let http: HttpTestingController;
  let otherTab: Channel;
  let staffTab: Channel;
  let heard: unknown[];

  beforeEach(() => {
    Channel.open.length = 0;
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = Channel;
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(Page);
    fixture.detectChanges();
    TestBed.tick();
    session = fixture.componentInstance.session;
    http = TestBed.inject(HttpTestingController);
    heard = [];
    otherTab = new Channel(CUSTOMER_SESSION_CHANNEL);
    otherTab.onmessage = event => heard.push(event.data);
    staffTab = new Channel('bx-session');
  });
  afterEach(() => {
    http.verify();
    delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  });

  it('asks only the customer area and counts a failing answer as signed out', async () => {
    http.expectNone('/api/customer/session');
    const first = session.load();
    const request = http.expectOne('/api/customer/session');
    expect(request.request.transferCache).toBe(false);
    request.flush({ authenticated: true, displayName: ' Carla Customer ' });
    await first;
    expect([session.ready(), session.signedIn(), session.name()]).toEqual([
      true,
      true,
      'Carla Customer',
    ]);

    const second = session.load();
    http.expectOne('/api/customer/session').flush(null, { status: 404, statusText: 'Not Found' });
    await second;
    expect([session.ready(), session.signedIn(), session.name()]).toEqual([true, false, null]);
    http.expectNone('/api/session');
    http.expectNone('/api/me');
  });

  it('signs in and out on its own paths and tells only the customer channel', async () => {
    const signedIn = session.signIn({
      email: 'c@example.invalid',
      password: 'p',
      hp: '',
      ...TOKEN,
    });
    const login = http.expectOne('/api/customer/login');
    expect(login.request.body).toEqual({
      email: 'c@example.invalid',
      password: 'p',
      hp: '',
      ...TOKEN,
    });
    login.flush({ authenticated: true, displayName: null });
    await signedIn;
    expect([session.signedIn(), session.name()]).toEqual([true, null]);
    expect(heard).toEqual(['identity-replaced']);

    const signedOut = session.signOut();
    const logout = http.expectOne('/api/customer/logout');
    expect(logout.request.body).toEqual({});
    logout.flush(null, { status: 204, statusText: 'No Content' });
    await signedOut;
    expect(session.signedIn()).toBe(false);
    expect(heard).toEqual(['identity-replaced', 'signed-out']);
    expect(Channel.open.filter(channel => channel.name === 'bx-session')).toEqual([staffTab]);
  });

  it('keeps the customer when a sign-in is refused or a sign-out fails', async () => {
    const loaded = session.load();
    http.expectOne('/api/customer/session').flush({ authenticated: true, displayName: 'Carla' });
    await loaded;
    const refused = session.signIn({ email: 'c@example.invalid', password: 'x', hp: '', ...TOKEN });
    http
      .expectOne('/api/customer/login')
      .flush({ code: 'invalid_credentials' }, { status: 401, statusText: 'Unauthorized' });
    await expect(refused).rejects.toMatchObject({ status: 401 });
    const failed = session.signOut();
    http
      .expectOne('/api/customer/logout')
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await expect(failed).rejects.toMatchObject({ status: 503 });
    expect(session.name()).toBe('Carla');
    expect(heard).toEqual([]);
  });

  it('drops the customer on a sign-out of another tab, never on a staff message', async () => {
    const loaded = session.load();
    http.expectOne('/api/customer/session').flush({ authenticated: true, displayName: 'Carla' });
    await loaded;
    staffTab.postMessage('signed-out');
    staffTab.postMessage('identity-replaced');
    expect(session.signedIn()).toBe(true);
    http.expectNone('/api/customer/session');

    otherTab.postMessage('signed-out');
    expect(session.signedIn()).toBe(false);
    // Another tab signed somebody in: this tab asks the server and takes no name from the message.
    otherTab.postMessage('identity-replaced');
    http.expectOne('/api/customer/session').flush({ authenticated: true, displayName: 'Dana' });
    await new Promise(resolve => setTimeout(resolve));
    expect(session.name()).toBe('Dana');
  });
});
