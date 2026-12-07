FROM php:8.2-fpm

# Install system dependencies
RUN apt-get update && apt-get install -y \
    libicu-dev \
    libonig-dev \
    libcurl4-openssl-dev \
    libzip-dev \
    libpng-dev \
    libjpeg-dev \
    libfreetype6-dev \
    zip \
    unzip \
    git \
    ffmpeg \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install intl mbstring pdo pdo_mysql mysqli curl zip gd \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Upload limits for media messages:
#   LINE video: <= 200MB, image: <= 10MB; php.ini leaves headroom for multipart overhead
RUN printf '%s\n' \
    'upload_max_filesize = 200M' \
    'post_max_size = 210M' \
    'max_execution_time = 300' \
    'memory_limit = 512M' \
    > /usr/local/etc/php/conf.d/zz-media-uploads.ini

# Install Composer globally
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

# Create entrypoint script
RUN echo '#!/bin/bash\n\
    set -e\n\
    cd /var/www/html\n\
    \n\
    # Always install/update composer dependencies to ensure they match lock file\n\
    echo "Checking composer dependencies..."\n\
    composer install --no-dev --optimize-autoloader --no-interaction\n\
    \n\
    # Set permissions\n\
    chmod -R 777 /var/www/html/writable 2>/dev/null || true\n\
    \n\
    # Uploaded media is served by nginx from public/media; must be writable by php-fpm\n\
    mkdir -p /var/www/html/public/media\n\
    chown -R www-data:www-data /var/www/html/public/media 2>/dev/null || true\n\
    chmod -R 775 /var/www/html/public/media 2>/dev/null || true\n\
    \n\
    # Start PHP-FPM\n\
    exec php-fpm\n\
    ' > /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 9000

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
