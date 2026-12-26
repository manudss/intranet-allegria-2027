#!/usr/bin/env python3
"""Verify SMTP submission, receipt policy and the trusted TLS name without sending DATA."""
import smtplib
import socket
import ssl
import sys
import time

HOST='mailpit.alegria2027.fr'
DOMAIN='test.alegria2027.fr'
CTX=ssl.create_default_context()


def need(ok):
    if not ok:
        raise ValueError('the expected SMTP policy was not observed')


class BoundTLS(smtplib.SMTP_SSL):
    def _get_socket(self, host, port, timeout):
        raw=socket.create_connection((host,port),timeout)
        try:
            return self.context.wrap_socket(raw,server_hostname=HOST)
        except Exception:
            raw.close()
            raise


def submission(host,port):
    with BoundTLS(host,port,timeout=7,context=CTX) as smtp:
        need(smtp.ehlo()[0]==250 and smtp.has_extn('auth'))
        need(smtp.mail('recette@'+DOMAIN)[0]==530)
        code,_=smtp.docmd('AUTH','PLAIN AHZlcmlmeS1pbnZhbGlkAHZlcmlmeS1pbnZhbGlk')
        need(code==535)


def mx(host,port):
    with smtplib.SMTP(host,port,timeout=7) as smtp:
        smtp._host=HOST
        need(smtp.ehlo()[0]==250 and smtp.has_extn('starttls') and not smtp.has_extn('auth'))
        need(smtp.starttls(context=CTX)[0]==220)
        need(smtp.ehlo()[0]==250 and not smtp.has_extn('auth'))
        need(smtp.mail('recette@'+DOMAIN)[0]==250)
        need(smtp.rcpt('outside@invalid.invalid')[0]==550)
        need(smtp.rcpt('recette-politique@'+DOMAIN)[0]==250)
        smtp.rset()


def run(phase):
    need(phase=='local')
    host,tls,mx_port='127.0.0.1',1465,1026
    for _ in range(4):
        try:
            submission(host,tls)
            mx(host,mx_port)
            print('Mailpit TLS, authentication separation, test-domain recipient filter and no external relay paths checked without DATA.')
            return
        except (OSError,smtplib.SMTPException,ValueError):
            time.sleep(3)
    raise ValueError('SMTP health, certificate or filtering proof unavailable')


if __name__=='__main__':
    try:
        run(sys.argv[1])
    except Exception as exc:
        raise SystemExit(f'Mailpit SMTP verification failed ({type(exc).__name__}); verify exposure before retrying.') from None
