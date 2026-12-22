window.__ModuleLoader__.load({
  id: 'cao-agent-bridge-dsh',
  factory(require) {
    const React = require('react');
    const EVENT_PATH = '/cao-agent-bridge/events';
    const ACK_PATH = '/cao-agent-bridge/ack';
    const MAX_PROCESSED = 300;
    const connections = new Map();
    const processedRequests = new Set();

    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function rememberRequest(requestId) {
      processedRequests.add(requestId);
      while (processedRequests.size > MAX_PROCESSED) {
        const oldest = processedRequests.values().next().value;
        if (typeof oldest !== 'string') break;
        processedRequests.delete(oldest);
      }
    }

    function sameRoot(left, right) {
      return typeof left === 'string'
        && typeof right === 'string'
        && left.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
          === right.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }

    function endpoint(resourcePath) {
      return new URL(resourcePath, window.location.origin).toString();
    }

    async function acknowledge(message, ok, reason) {
      try {
        await fetch(endpoint(ACK_PATH), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            deliveryId: message.deliveryId,
            requestId: message.requestId,
            ok,
            reason
          })
        });
      } catch {
        // The Host will time out the delivery. The reference was never inserted twice.
      }
    }

    async function appendReference(connection, text) {
      let lastReason = 'no-input';
      for (let attempt = 0; attempt < 8; attempt++) {
        const latest = connection.latest;
        if (!latest || !latest.inputActions || !latest.input) {
          lastReason = 'no-input';
          await delay(20);
          continue;
        }
        const input = latest.input;
        if (input.phase !== 'plain') return { ok: false, reason: 'busy' };
        if (!sameRoot(latest.root, connection.root)) return { ok: false, reason: 'stale-session' };

        const separator = input.draft.length > 0 && !/\s$/.test(input.draft) ? ' ' : '';
        const span = {
          start: input.draft.length,
          end: input.draft.length,
          draftRev: input.draftRev
        };
        // The native input actions guard the edit against a stale draftRev.
        // A false result usually means React has not published the new draft yet.
        if (latest.inputActions.insertText(separator + text + ' ', span)) return { ok: true };
        lastReason = 'draft-changed';
        await delay(20 + attempt * 15);
      }
      return { ok: false, reason: lastReason };
    }

    async function handleInsert(connection, message) {
      if (connection.closed) return;
      if (processedRequests.has(message.requestId)) {
        await acknowledge(message, true);
        return;
      }
      const outcome = await appendReference(connection, message.text);
      if (!outcome.ok) {
        await acknowledge(message, false, outcome.reason);
        return;
      }
      rememberRequest(message.requestId);
      await acknowledge(message, true);
    }

    function closeConnection(connection) {
      if (connection.closed) return;
      connection.closed = true;
      clearTimeout(connection.retryTimer);
      connection.retryTimer = undefined;
      if (connection.source) connection.source.close();
      connection.source = null;
      if (connections.get(connection.sessionId) === connection) {
        connections.delete(connection.sessionId);
      }
    }

    function openConnection(connection) {
      if (typeof EventSource !== 'function') return;
      const url = new URL(endpoint(EVENT_PATH));
      url.searchParams.set('sessionId', connection.sessionId);
      url.searchParams.set('root', connection.root);
      const connect = () => {
        if (connection.closed) return;
        const source = new EventSource(url.toString());
        connection.source = source;
        source.addEventListener('open', () => {
          connection.retryDelay = 1000;
        });
        source.addEventListener('insert', (event) => {
          let message;
          try {
            message = JSON.parse(event.data);
          } catch {
            return;
          }
          if (!message
            || typeof message.requestId !== 'string'
            || typeof message.deliveryId !== 'string'
            || typeof message.text !== 'string'
            || message.text.length === 0) {
            return;
          }
          // Serialize edits per composer so two quick shortcuts use successive revisions.
          connection.queue = connection.queue
            .then(() => handleInsert(connection, message))
            .catch(() => acknowledge(message, false, 'client-error'));
        });
        source.addEventListener('error', () => {
          if (connection.closed || connection.source !== source) return;
          // Native EventSource gives up permanently after a non-event-stream
          // response (for example while the Host plugin reloads), so own the
          // retry and reopen against the route once it returns.
          source.close();
          connection.source = null;
          const wait = connection.retryDelay;
          connection.retryDelay = Math.min(wait * 2, 5000);
          connection.retryTimer = setTimeout(connect, wait);
        });
      };
      connect();
    }

    function acquireConnection(sessionId, root) {
      let connection = connections.get(sessionId);
      if (connection && sameRoot(connection.root, root)) {
        connection.refs += 1;
        return connection;
      }
      if (connection) closeConnection(connection);
      connection = {
        sessionId,
        root,
        refs: 1,
        closed: false,
        source: null,
        retryTimer: undefined,
        retryDelay: 1000,
        latest: null,
        queue: Promise.resolve()
      };
      connections.set(sessionId, connection);
      openConnection(connection);
      return connection;
    }

    function releaseConnection(connection) {
      if (connection.closed) return;
      connection.refs -= 1;
      if (connection.refs <= 0) closeConnection(connection);
    }

    function closeAllConnections() {
      for (const connection of [...connections.values()]) closeConnection(connection);
    }

    function AgentBridgeSubscriber(props) {
      const sessionId = props.sessionId;
      const useInput = props.useInput;
      const useSessions = props.useSessions;
      const inputActions = props.inputActions;
      const root = useSessions((state) => {
        const summary = state.byId[sessionId];
        return summary && typeof summary.cwd === 'string' ? summary.cwd : '';
      });
      const input = useInput((state) => state);
      const connectionRef = React.useRef(null);
      const latest = { input, inputActions, sessionId, root };
      if (connectionRef.current) connectionRef.current.latest = latest;

      React.useEffect(() => {
        if (!root) return undefined;
        const connection = acquireConnection(sessionId, root);
        connectionRef.current = connection;
        connection.latest = latest;
        return () => {
          if (connectionRef.current === connection) connectionRef.current = null;
          releaseConnection(connection);
        };
      }, [sessionId, root]);

      return null;
    }

    function apply(ctx) {
      ctx.slots.inject('conversation.session.header.actions', () =>
        ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'cao-agent-bridge.subscriber.header',
          order: 1000
        }, AgentBridgeSubscriber)
      );
      ctx.slots.inject('conversation.hero.options', () =>
        ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'cao-agent-bridge.subscriber.hero',
          order: 1000
        }, AgentBridgeSubscriber)
      );
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => closeAllConnections());
      }
    }

    return {
      inject: ['slots'],
      apply
    };
  }
});
