/* PORT: every database request carries the signed-in person's own sign-in.
 *
 * The module pages (Estate Info, FFB Production, Rainfall, Carlos, Management
 * Report, Weighbridge) read and write the database with plain fetch(). They
 * used to send only the public key, which the database treats as "nobody
 * signed in" — so the tables had to be open to the whole internet.
 *
 * This file is loaded in the <head> of those pages, after supabase-js. It
 * swaps the public key in the Authorization header for the Supabase sign-in
 * the person received from MJM Intranet (stock-sso), kept fresh by
 * supabase-js. The database can then refuse everyone who is not signed in
 * (see supabase/migrations/20261212100000_port_lock_down.sql).
 *
 * No sign-in, or one the database no longer accepts: the person is sent back
 * to MJM Intranet to sign in again.
 */
(function () {
    'use strict';
    var SUPABASE_URL = 'https://pxzvayptwpvuvlenmdwp.supabase.co';
    var KEY = 'sb_publishable_tKap42sXnzGzmVUoLAw4xQ__bkXq8l_';
    var INTRANET_URL = 'https://mjm.opispro.com/';
    var SESSION_KEY = 'opp_auth_session';
    var REST = SUPABASE_URL + '/rest/v1/';

    var client = null;
    function sb() {
        if (!client && window.supabase && typeof window.supabase.createClient === 'function') {
            client = window.supabase.createClient(SUPABASE_URL, KEY);
        }
        return client;
    }

    /** The person's current access token (refreshed when needed), or null. */
    async function accessToken() {
        try {
            var c = sb();
            if (!c) return null;
            var r = await c.auth.getSession();
            return r && r.data && r.data.session ? r.data.session.access_token : null;
        } catch (e) { return null; }
    }

    var leaving = false;
    function signInAgain() {
        if (leaving) return;
        leaving = true;
        try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
        location.href = INTRANET_URL;
    }

    var nativeFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
        // Only the database (REST) calls these pages make with a URL string
        if (typeof input !== 'string' || input.indexOf(REST) !== 0) return nativeFetch(input, init);
        var token = await accessToken();
        var opt = Object.assign({}, init || {});
        var headers = new Headers(opt.headers || {});
        headers.set('apikey', KEY);
        if (token) headers.set('Authorization', 'Bearer ' + token);
        opt.headers = headers;
        var res = await nativeFetch(input, opt);
        // 401 = the database does not know who this is (not signed in / sign-in expired)
        if (res.status === 401) signInAgain();
        return res;
    };

    window.PortAuth = { accessToken: accessToken, signInAgain: signInAgain };
})();
