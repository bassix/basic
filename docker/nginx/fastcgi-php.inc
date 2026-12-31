# Shared by the locations that hand a request to PHP (/index.php for everything under /api, on the public and the SSR
# listener). The front controller is fixed; REQUEST_URI stays the original request.
include fastcgi_params;
fastcgi_param SCRIPT_FILENAME $realpath_root/index.php;
fastcgi_param SCRIPT_NAME /index.php;
fastcgi_param DOCUMENT_URI /index.php;
fastcgi_param DOCUMENT_ROOT $realpath_root;
fastcgi_param HTTP_X_FORWARDED_FOR $client_addr;
fastcgi_param HTTP_X_FORWARDED_PROTO $forwarded_proto;
fastcgi_param HTTP_X_FORWARDED_HOST $host;
fastcgi_param HTTP_X_FORWARDED_PORT $forwarded_port;
fastcgi_param HTTP_X_FORWARDED_PREFIX "";
fastcgi_param HTTP_FORWARDED "";
fastcgi_param HTTP_X_REQUEST_ID $request_id;
